---
name: Diagnosis report
about: File a scrubbed report produced with diagnosing-superpowers
title: ''
labels: bug, automated-issue-report
assignees: ''
---

- [ ] I searched existing issues and this is not a duplicate

Every value in this form must be scrubbed per `references/redaction-policy.md`
(home paths become `~`, secrets `<SECRET-n>`, private repos `<REPO-n>`) before
posting; do not paste raw sensitive values.

## Environment (required)

| Field | Value |
|-------|-------|
| Superpowers version | <version> |
| Harness (Claude Code, Cursor, etc.) | <harness> |
| Harness version | <version> |
| Your model + version | <model ids seen> |
| All plugins installed | <list> |
| OS + shell | <os version>, <shell> |

## Is this a Superpowers issue or a platform issue?

- [ ] I confirmed this issue does not occur without Superpowers installed

## What happened?

<Problem statement and triage verdict, scrubbed per references/redaction-policy.md.>

## Steps to reproduce

1. <first human prompt, scrubbed per references/redaction-policy.md>
2. <the turns leading to the problem, one line each, scrubbed>
3. <the observable>

## Expected behavior

<from the problem statement>

## Actual behavior

<from the triage verdict>

## Debug log or conversation transcript

Session id(s): <ids>. Delivered local archive: <path, redaction level <level> | none built>.
Attached bundle: <no claim; attach only after approval>.
Superpowers involvement per the diagnosis report: <possible | likely>, with evidence at <transcript lines>.
This report does not propose a fix.
