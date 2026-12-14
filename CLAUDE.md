# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## First: Read AGENTS.md

Before doing any task, read `AGENTS.md`. It is the authoritative AI entry map — it defines the 7-phase pipeline (P1→P7), which agent role to load, document contracts, handoff record format, and iron laws. This CLAUDE.md is a supplement, not a replacement.

---

## Commands

### Structure Check
```bash
bash scripts/check-structure.sh   # Verify framework directory structure
```

### Tests
```bash
bash scripts/test.sh              # Run project tests
```

### Lint
```bash
bash scripts/lint.sh              # Run linter
```

### Deploy
```bash
bash scripts/deploy.sh            # Print manual deployment guidance only
```

Read `AGENTS.md` for verification, notification and human stage confirmation; project configuration lives in `harness.json` (field comments are inside the file).

Always use `scripts/` — they handle path resolution and environment checks. Don't invoke runtime commands directly.

### Environment
```bash
cp .env.example .env              # then edit project-specific variables
```

---

## Architecture

> This is a **template repository**. Fork/clone it for your project, then replace this section with your project's actual architecture.

### Typical Request Flow

```
Entry Point → Router / Controller → Business Logic → Data Layer → External Services
```

Document your project's request flow here after forking.

### Startup Order

Document your project's initialization order here after forking.

### Plugin / Extension System

Document how to add new modules, tools, or handlers here after forking.

---

## Key File Reference

| Need | File |
|---|---|
| Pipeline rules, agent roles, iron laws | `AGENTS.md` |
| Security prohibitions (highest priority) | `security/constraints.md` |
| Directory & naming rules | `standards/structure.md` |
| Code standards (naming, error handling, testing) | `standards/coding.md` |
| Memory archival rules | `memory/RECORD_RULE.md` |
| Phase document templates | `docs/features/_template/` |
| Global architecture design | `docs/design/architecture.md` |
| Product requirements | `docs/product/requirement.md` |
| Technical debt tracking | `docs/plans/debt/debt.md` |
| Agent prompts (7 roles) | `agents/*.md` |
