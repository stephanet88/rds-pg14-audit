---
name: rds-pg14-audit
description: Read-only estimate of AWS RDS and Aurora PostgreSQL 11-14 Extended Support surcharges from Terraform, CDK, CloudFormation or describe-db-instances JSON using the free rds-pg14-audit CLI. Use when asked what RDS PostgreSQL 14 will cost after 1 Mar 2027 or which instances are exposed.
---

# RDS PostgreSQL 14 surcharge audit (free, read-only)

Find RDS and Aurora PostgreSQL 11 to 14 instances and estimate the Extended Support surcharge. This skill does not upgrade anything.

## Rules

1. Do not run any AWS command that changes state. `aws rds describe-db-instances` is the only AWS call this skill uses, and only if the user agrees to it.
2. Do not edit infrastructure code.
3. `describe-db-instances` output contains endpoints and account details. Keep it local and out of git.
4. Do not invent rates. Use the numbers in the CLI output.

## Run

Needs Node.js 20 or newer. No dependencies, no network calls by the CLI itself.

Both commands are pinned to the v1.2.0 commit. Keep the full SHA, do not swap it for a branch.

Scan a Terraform, CDK or CloudFormation repo:

```bash
npx --yes --allow-git=root github:stephanet88/rds-pg14-audit#373c1a25e1c22fa6690e2c16f5ddb8cedbbe8783 --repo ./infra --json
```

Or audit live instances:

```bash
aws rds describe-db-instances --region us-east-1 --output json \
  | npx --yes --allow-git=root github:stephanet88/rds-pg14-audit#373c1a25e1c22fa6690e2c16f5ddb8cedbbe8783 --rds-json - --region us-east-1 --json
```

npm 12 needs `--allow-git=root`. Older npm versions ignore it, some with a warning on stderr. If npx is blocked, clone and run directly:

```bash
git clone https://github.com/stephanet88/rds-pg14-audit.git /tmp/rds-pg14-audit \
  && git -C /tmp/rds-pg14-audit checkout --detach 373c1a25e1c22fa6690e2c16f5ddb8cedbbe8783 \
  && node /tmp/rds-pg14-audit/cli.js --repo ./infra --json
```

Regions: leave `--region` out for repo scans so the CLI reads it from the provider. If the repo does not set one, ask the user and pass `--region`. 40 regions have built-in rates (`--help` lists them). A detected region without rates falls back to `us-east-1` rates with a `WARN` entry in `warnings`: report those amounts as a baseline estimate, not the real regional cost.

Exit codes: `0` no PostgreSQL 11 to 14 found, `1` exposure found, `2` usage or input error, `3` nothing found but some databases could not be read. Exit 1 is a normal audit result, not a crash. If `warnings` has entries ending in `skipped.`, do not call the repo clean: those databases could not be checked.

Use `--md` instead of `--json` for a Markdown report for finance.

## Report

1. From `summary`: exposed instances, billable vCPUs, monthly and annual cost in years 1 and 2, year 3 cost, and `remainingTotal`, what is still to pay from `asOf` until Extended Support ends. Amounts are in USD. `null` means not known, never report it as 0.
2. A table from `instances`, most expensive first: `id`, `engineVersion`, `instanceClass`, `role`, `multiAz`, `region`, `annualYear12`, `file:line`.
3. Everything in `warnings`, plus the count of `unpricedInstances`, which are left out of the totals, and of `extendedSupportOff`: AWS upgrades those itself, with downtime.
4. Caveats: compute surcharge only, IaC scanning is pattern based, and current AWS pricing should be checked before budgeting.

## Getting off PostgreSQL 14

Upgrade planning is outside this free skill. A free calculator, and a written upgrade plan if you want one (EUR 500): https://ackly.app/rds/
