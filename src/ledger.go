package main

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

const (
	callsLimit = 100
	budget     = 1_000_000 // 微美元
)

var china = time.FixedZone("CST", 8*3600)

type quotaLimits struct{ Projects, Rounds int }

func defaultLimits() quotaLimits { return quotaLimits{Projects: 3, Rounds: 10} }

type ledger struct {
	limits quotaLimits
	db     *sql.DB
	clock  func() time.Time
}
type task struct {
	QuotaProject string
	LegacySlot   bool
	binding
	Subject, ID, Digest, Payer, Provider, Model, Day, State, Artifact, Hash string
	Attempt                                                                 int
	Expires                                                                 int64
}
type projectUsage struct {
	Used      int `json:"used"`
	Reserved  int `json:"reserved"`
	Available int `json:"available"`
}
type quota struct {
	RoundLimit int                     `json:"roundLimit"`
	Projects   map[string]projectUsage `json:"projects"`
	Limit      int                     `json:"limit"`
	Used       int                     `json:"used"`
	Reserved   int                     `json:"reserved"`
	Available  int                     `json:"available"`
	ResetAt    time.Time               `json:"resetAt"`
	Platform   bool                    `json:"platformAvailable"`
}

const schema = `
CREATE TABLE IF NOT EXISTS subjects (digest TEXT PRIMARY KEY, id TEXT UNIQUE, last_seen INTEGER);
CREATE TABLE IF NOT EXISTS requests (
 subject TEXT, id TEXT, digest TEXT, payer TEXT, provider TEXT, model TEXT,
 day TEXT, state TEXT, attempt INTEGER, artifact TEXT DEFAULT '', hash TEXT DEFAULT '',
 expires INTEGER, PRIMARY KEY(subject,id));
CREATE TABLE IF NOT EXISTS request_projects (
 subject TEXT NOT NULL, id TEXT NOT NULL, project TEXT NOT NULL, PRIMARY KEY(subject,id));
CREATE TABLE IF NOT EXISTS edit_bases(
 subject TEXT,id TEXT,project TEXT NOT NULL,version TEXT NOT NULL,revision TEXT NOT NULL,PRIMARY KEY(subject,id));
CREATE INDEX IF NOT EXISTS user_day ON requests(subject,day,payer,state);
CREATE INDEX IF NOT EXISTS expiry ON requests(expires);
CREATE TABLE IF NOT EXISTS attempts (
 subject TEXT, id TEXT, n INTEGER CHECK(n IN (0,1)), day TEXT, held INTEGER NOT NULL,
 actual INTEGER, PRIMARY KEY(subject,id,n));
CREATE INDEX IF NOT EXISTS spend_day ON attempts(day);
CREATE TABLE IF NOT EXISTS limits (bucket INTEGER, scope TEXT, hits INTEGER, PRIMARY KEY(bucket,scope));
CREATE TABLE IF NOT EXISTS flags (name TEXT PRIMARY KEY);
`

func openLedger(path string, clock func() time.Time) (*ledger, error) {
	db, err := sql.Open("sqlite3", path+"?_busy_timeout=5000&_txlock=immediate&_journal_mode=WAL&_synchronous=FULL")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	// 单进程。崩溃时若已经发出请求，保留成本上限，绝不重新发起。
	if _, err = db.Exec(schema + "UPDATE requests SET state='released' WHERE state IN ('running','repairing','pairing')"); err != nil {
		db.Close()
		return nil, err
	}
	return &ledger{db: db, clock: clock, limits: defaultLimits()}, nil
}
func (l *ledger) write(fn func(*sql.Tx, time.Time) error) error {
	tx, e := l.db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	now := l.clock().In(china)
	if _, e = tx.Exec("UPDATE requests SET state='expired' WHERE expires<=? AND state IN ('running','repairing','awaiting_mount','pairing')", now.Unix()); e != nil {
		return e
	}
	if e = fn(tx, now); e != nil {
		return e
	}
	return tx.Commit()
}
func (l *ledger) clean() error {
	return l.write(func(tx *sql.Tx, now time.Time) error {
		cutoff := now.Add(-48 * time.Hour)
		for _, q := range []struct {
			sql string
			val any
		}{
			{"DELETE FROM attempts WHERE day<?", cutoff.Format(time.DateOnly)},
			{"DELETE FROM request_projects WHERE (subject,id) IN (SELECT subject,id FROM requests WHERE expires<?)", cutoff.Unix()},
			{"DELETE FROM edit_bases WHERE (subject,id) IN (SELECT subject,id FROM requests WHERE expires<?)", cutoff.Unix()},
			{"DELETE FROM requests WHERE expires<?", cutoff.Unix()},
			{"DELETE FROM limits WHERE bucket<?", now.Unix()/60 - 2},
			{"DELETE FROM subjects WHERE last_seen<?", now.AddDate(0, 0, -90).Unix()}} {
			if _, e := tx.Exec(q.sql, q.val); e != nil {
				return e
			}
		}
		return nil
	})
}
func (l *ledger) allow(scope string, max int) error {
	r, e := l.db.Exec(`INSERT INTO limits VALUES(?,?,1) ON CONFLICT(bucket,scope)
 DO UPDATE SET hits=hits+1 WHERE hits<?`, l.clock().Unix()/60, scope, max)
	return changed(r, e, "RATE_LIMITED")
}
func changed(r sql.Result, e error, code string) error {
	if e != nil {
		return e
	}
	n, e := r.RowsAffected()
	if e != nil {
		return e
	}
	if n != 1 {
		return fault(code)
	}
	return nil
}

// One project occupies one place even with multiple pending requests. The
// per-project counter charges a round only when its first preview mounts.
func (l *ledger) account(tx *sql.Tx, sub string, now time.Time) (quota, error) {
	q := quota{Limit: l.limits.Projects, RoundLimit: l.limits.Rounds, Projects: make(map[string]projectUsage),
		ResetAt: time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, china)}
	rows, e := tx.Query(`SELECT coalesce(p.project,''),count(*) FILTER(WHERE state='committed'),
 count(*) FILTER(WHERE state!='committed')
 FROM requests r LEFT JOIN request_projects p USING(subject,id)
 WHERE subject=? AND day=? AND payer='platform' AND state IN ('committed','running','repairing','awaiting_mount')
 GROUP BY coalesce(p.project,'')`, sub, now.Format(time.DateOnly))
	if e != nil {
		return q, e
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var usage projectUsage
		if err := rows.Scan(&id, &usage.Used, &usage.Reserved); err != nil {
			return q, err
		}
		usage.Available = max(0, q.RoundLimit-usage.Used-usage.Reserved)
		q.Projects[id] = usage
		if usage.Used > 0 {
			q.Used++
		} else {
			q.Reserved++
		}
	}
	if err := rows.Err(); err != nil {
		return q, err
	}
	q.Available = max(0, q.Limit-q.Used-q.Reserved)
	q.Platform, e = affordable(tx, now, platformHold)
	return q, e
}

// Older releases only retained one browser snapshot and did not record its
// project on creation. Only the original storage slot can inherit those rows.
func (l *ledger) reserveProject(tx *sql.Tx, t task, now time.Time) error {
	project := t.QuotaProject
	if project == "" {
		project = t.ID
	}
	if t.LegacySlot {
		// The transaction attaches only unassigned rows of this browser and day.
		// Once mapped, retries and other tabs cannot move them to another project.
		if _, err := tx.Exec(`INSERT OR IGNORE INTO request_projects(subject,id,project)
 SELECT subject,id,? FROM requests WHERE subject=? AND day=? AND payer='platform'`, project, t.Subject, now.Format(time.DateOnly)); err != nil {
			return err
		}
	}
	q, err := l.account(tx, t.Subject, now)
	if err != nil {
		return err
	}
	if usage, ok := q.Projects[project]; ok {
		if usage.Available <= 0 {
			return fault("ROUND_LIMIT")
		}
	} else if q.Available <= 0 {
		return fault("PROJECT_LIMIT")
	}
	_, err = tx.Exec("INSERT INTO request_projects(subject,id,project) VALUES(?,?,?)", t.Subject, t.ID, project)
	return err
}
func affordable(tx *sql.Tx, now time.Time, bound int) (bool, error) {
	var ok bool
	e := tx.QueryRow(`SELECT count(*)<? AND coalesce(sum(coalesce(actual,held)),0)+?<=?
 AND NOT EXISTS (SELECT 1 FROM flags WHERE name='paused')
 FROM attempts WHERE day=?`, callsLimit, bound, budget, now.Format(time.DateOnly)).Scan(&ok)
	return bound > 0 && ok, e
}
func (l *ledger) balance(sub string) (q quota, e error) {
	e = l.write(func(tx *sql.Tx, now time.Time) error { var err error; q, err = l.account(tx, sub, now); return err })
	return
}

type querier interface{ QueryRow(string, ...any) *sql.Row }

func find(db querier, sub, id string) (t task, e error) {
	t.Subject = sub
	t.ID = id
	e = db.QueryRow(`SELECT digest,payer,provider,model,day,state,attempt,artifact,hash,expires,
 coalesce(project,''),coalesce(version,''),coalesce(revision,'')
 FROM requests LEFT JOIN edit_bases USING(subject,id) WHERE subject=? AND id=?`, sub, id).Scan(&t.Digest, &t.Payer, &t.Provider, &t.Model, &t.Day, &t.State, &t.Attempt, &t.Artifact, &t.Hash, &t.Expires, &t.ProjectID, &t.BaseVersionID, &t.BaseRevision)
	return
}
func hold(tx *sql.Tx, t task, now time.Time, bound int) error {
	ok, e := affordable(tx, now, bound)
	if e != nil {
		return e
	}
	if !ok {
		return fault("BUDGET_EXHAUSTED")
	}
	_, e = tx.Exec("INSERT INTO attempts VALUES(?,?,?,?,?,NULL)", t.Subject, t.ID, t.Attempt, now.Format(time.DateOnly), bound)
	return e
}
func (l *ledger) begin(t task, bound int) error {
	return l.write(func(tx *sql.Tx, now time.Time) error {
		old, e := find(tx, t.Subject, t.ID)
		if e == nil {
			if old.Digest != t.Digest || old.Payer != t.Payer {
				return fault("KEY_CONFLICT")
			}
			return fault("DUPLICATE")
		}
		if !errors.Is(e, sql.ErrNoRows) {
			return e
		}
		state := "pairing"
		if t.Payer == "platform" {
			if e = l.reserveProject(tx, t, now); e != nil {
				return e
			}
			if e = hold(tx, t, now, bound); e != nil {
				return e
			}
			state = "running"
		}
		if t.BaseRevision != "" {
			if _, e = tx.Exec("INSERT INTO edit_bases VALUES(?,?,?,?,?)", t.Subject, t.ID, t.ProjectID, t.BaseVersionID, t.BaseRevision); e != nil {
				return e
			}
		}
		_, e = tx.Exec(`INSERT INTO requests(subject,id,digest,payer,provider,model,day,state,attempt,expires)
 VALUES(?,?,?,?,?,?,?,?,0,?)`, t.Subject, t.ID, t.Digest, t.Payer, t.Provider, t.Model, now.Format(time.DateOnly), state, now.Unix()+180)
		return e
	})
}

type evidence struct {
	binding
	ArtifactID string `json:"artifactId"`
	Hash       string `json:"sha256"`
	Attempt    int    `json:"attempt"`
	Result     string `json:"result,omitempty"`
	Category   string `json:"category,omitempty"`
	Line       int    `json:"line,omitempty"`
	Column     int    `json:"column,omitempty"`
}

func (v evidence) matches(t task) bool {
	return v.binding == t.binding && t.Payer == "platform" && t.Attempt == v.Attempt && v.ArtifactID != "" && t.Artifact == v.ArtifactID && t.Hash == v.Hash
}
func (l *ledger) outcome(sub, id string, v evidence) error {
	state := "released"
	if v.Result == "mounted" {
		state = "committed"
	} else if v.Result != "failed" {
		return fault("INVALID_INPUT")
	}
	return l.write(func(tx *sql.Tx, now time.Time) error {
		t, e := find(tx, sub, id)
		if e != nil {
			return e
		}
		if !v.matches(t) {
			return fault("STALE_ATTEMPT")
		}
		// Only a matching receipt can establish that the hold expired unpaid.
		if t.State == "expired" {
			return fault("RESERVATION_EXPIRED")
		}
		if t.State == state {
			return nil
		}
		r, e := tx.Exec("UPDATE requests SET state=? WHERE subject=? AND id=? AND state='awaiting_mount'", state, sub, id)
		return changed(r, e, "STALE_ATTEMPT")
	})
}
func (l *ledger) repair(sub, id string, v evidence, bound int) error {
	return l.write(func(tx *sql.Tx, now time.Time) error {
		t, e := find(tx, sub, id)
		if e != nil {
			return e
		}
		if !v.matches(t) || t.Attempt != 0 || t.State != "awaiting_mount" {
			return fault("STALE_ATTEMPT")
		}
		t.Attempt = 1
		if e = hold(tx, t, now, bound); e != nil {
			return e
		}
		_, e = tx.Exec(`UPDATE requests SET state='repairing',attempt=1,artifact='',hash='',expires=min(expires+180,?)
 WHERE subject=? AND id=?`, now.Unix()+180, sub, id)
		return e
	})
}
func (l *ledger) consume(sub, id string) error {
	r, e := l.db.Exec(`UPDATE requests SET state='running',expires=? WHERE subject=? AND id=? AND state='pairing' AND expires>?`, l.clock().Unix()+180, sub, id, l.clock().Unix())
	return changed(r, e, "INTENT_EXPIRED")
}

// 费用按尝试入账，即使预览失败仍保留用量。缺少可靠用量时继续按最坏成本冻结。
func (l *ledger) finish(t task, a *artifact, actual int) error {
	return l.write(func(tx *sql.Tx, now time.Time) error {
		if actual >= 0 && t.Payer == "platform" {
			r, e := tx.Exec("UPDATE attempts SET actual=? WHERE subject=? AND id=? AND n=? AND actual IS NULL", actual, t.Subject, t.ID, t.Attempt)
			if e = changed(r, e, "STALE_ATTEMPT"); e != nil {
				return e
			}
			if _, e = tx.Exec("INSERT OR IGNORE INTO flags SELECT 'paused' WHERE EXISTS(SELECT 1 FROM attempts WHERE actual>held)"); e != nil {
				return e
			}
		}
		state, aid, hash := "released", "", ""
		if a != nil {
			state, aid, hash = "awaiting_mount", a.ID, a.Hash
		}
		if t.Payer != "platform" {
			state = "completed"
		}
		r, e := tx.Exec(`UPDATE requests SET state=?,artifact=?,hash=? WHERE subject=? AND id=? AND attempt=? AND state IN ('running','repairing')`, state, aid, hash, t.Subject, t.ID, t.Attempt)
		return changed(r, e, "STALE_ATTEMPT")
	})
}
func (l *ledger) sanity() error {
	var result string
	if e := l.db.QueryRow("PRAGMA quick_check").Scan(&result); e != nil {
		return e
	}
	if result != "ok" {
		return fmt.Errorf("ledger integrity check failed")
	}
	return nil
}
