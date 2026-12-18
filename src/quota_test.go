package main

import (
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func commitRound(t *testing.T, l *ledger, sub, project string) {
	t.Helper()
	job := task{Subject: sub, ID: rid(), Payer: "platform", QuotaProject: project}
	must(t, l.begin(job, 10))
	a := &artifact{ID: random(16), Hash: random(32)}
	must(t, l.finish(job, a, 5))
	v := evidence{ArtifactID: a.ID, Hash: a.Hash, Result: "mounted"}
	must(t, l.outcome(sub, job.ID, v))
	must(t, l.outcome(sub, job.ID, v))
}

func TestProjectQuotaDayAndRestart(t *testing.T) {
	now := time.Date(2026, 12, 18, 23, 59, 57, 0, china)
	path := filepath.Join(t.TempDir(), "projects.sqlite")
	clock := func() time.Time { return now }
	l, e := openLedger(path, clock)
	must(t, e)
	ids := []string{rid(), rid(), rid()}
	for _, project := range ids {
		commitRound(t, l, "a", project)
	}
	for range 9 {
		commitRound(t, l, "a", ids[0])
	}
	must(t, l.db.Close())
	l, e = openLedger(path, clock)
	must(t, e)
	defer l.db.Close()
	q, e := l.balance("a")
	must(t, e)
	check(t, q.Limit == 3 && q.RoundLimit == 10 && q.Available == 0 && q.Projects[ids[0]].Used == 10 && q.Projects[ids[1]].Available == 9)
	taskFor := func(p string) task { return task{Subject: "a", ID: rid(), QuotaProject: p, Payer: "platform"} }
	check(t, l.begin(taskFor(ids[0]), 10) == fault("ROUND_LIMIT"))
	check(t, l.begin(taskFor(rid()), 10) == fault("PROJECT_LIMIT"))
	commitRound(t, l, "a", ids[1])
	commitRound(t, l, "b", ids[0])
	other, e := l.balance("b")
	must(t, e)
	check(t, other.Available == 2 && other.Projects[ids[0]].Available == 9)
	now = now.Add(4 * time.Second)
	q, e = l.balance("a")
	must(t, e)
	check(t, q.Available == 3 && len(q.Projects) == 0)
	commitRound(t, l, "a", ids[0])
}

func TestRoundAdmissionRace(t *testing.T) {
	s, _, now := newTest(t)
	*now = now.Add(-time.Hour)
	project := rid()
	for range 9 {
		commitRound(t, s.ledger, "a", project)
	}
	var won atomic.Int32
	var wg sync.WaitGroup
	for range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := s.begin(task{Subject: "a", ID: rid(), Payer: "platform", QuotaProject: project}, 10)
			if err == nil {
				won.Add(1)
			} else if err != fault("ROUND_LIMIT") {
				t.Errorf("admission %v", err)
			}
		}()
	}
	wg.Wait()
	q, e := s.balance("a")
	must(t, e)
	check(t, won.Load() == 1 && q.Projects[project].Reserved == 1 && q.Projects[project].Available == 0)
	*now = now.Add(181 * time.Second)
	q, e = s.balance("a")
	must(t, e)
	check(t, q.Projects[project].Available == 1 && q.Projects[project].Reserved == 0)
}

func TestLegacyProjectQuota(t *testing.T) {
	s, _, now := newTest(t)
	_, e := s.db.Exec("INSERT INTO requests(subject,id,day,payer,state,expires) VALUES(?,?,?,'platform','committed',?)", "a", rid(), now.Format(time.DateOnly), now.Unix()+180)
	must(t, e)
	project := rid()
	q, e := s.balance("a")
	must(t, e)
	check(t, q.Projects[""].Available == 9)
	other := rid()
	commitRound(t, s.ledger, "a", other)
	q, e = s.balance("a")
	must(t, e)
	check(t, q.Projects[""].Available == 9 && q.Projects[other].Available == 9)
	job := task{Subject: "a", ID: rid(), Payer: "platform", QuotaProject: project, LegacySlot: true, binding: binding{project, random(16), rid()}}
	must(t, s.begin(job, 10))
	q, e = s.balance("a")
	must(t, e)
	check(t, len(q.Projects) == 2 && q.Projects[other].Available == 9 && q.Projects[project].Used == 1 && q.Projects[project].Available == 8)
	must(t, s.finish(job, nil, 1))
	q, e = s.balance("a")
	must(t, e)
	check(t, q.Projects[project].Available == 9)
}

func TestProjectUsageAPI(t *testing.T) {
	s, f, _ := newTest(t)
	s.limits = quotaLimits{Projects: 1, Rounds: 2}
	api := s.api()
	auth := token(t, s)
	create := createInput("数独")
	edit := editRequest("晚间数独")
	edit.Project = create.Project
	for _, input := range []input{create, edit} {
		id := rid()
		path := "/v1/generations"
		if input.Base != nil {
			path = "/v1/edits"
		}
		out := call(t, api, s.Origin, path, auth, id, input, 200)
		proof := proof(out)
		if input.Base != nil {
			proof.binding = binding{input.Project, input.Base.VersionID, input.Base.Revision}
		}
		call(t, api, s.Origin, "/v1/generations/"+id+"/outcome", auth, "", proof, 200)
	}
	q := call(t, api, s.Origin, "/v1/quota", auth, "", nil, 200)
	usage := q["projects"].(map[string]any)[create.Project].(map[string]any)
	check(t, q["limit"] == float64(1) && q["roundLimit"] == float64(2) && usage["available"] == float64(0))
	rejected := call(t, api, s.Origin, "/v1/edits", auth, rid(), edit, 429)
	check(t, rejected["code"] == "ROUND_LIMIT" && f.count.Load() == 2)
}

func TestQuotaSettings(t *testing.T) {
	t.Setenv("DAMS_PROJECT_LIMIT", "4")
	t.Setenv("DAMS_DAILY_ROUNDS", "12")
	limits, err := readLimits()
	must(t, err)
	check(t, limits.Projects == 4 && limits.Rounds == 12)
	for _, key := range []string{"DAMS_PROJECT_LIMIT", "DAMS_DAILY_ROUNDS"} {
		t.Run(key, func(t *testing.T) {
			for _, v := range []string{"0", "-1", "1.2", "10001", ""} {
				t.Setenv(key, v)
				_, err := readLimits()
				check(t, err != nil)
			}
		})
	}
}
