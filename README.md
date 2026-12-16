# rds-pg14-audit

Zero-dependency Node.js CLI that estimates the AWS RDS PostgreSQL Extended Support surcharge for RDS and Aurora PostgreSQL 11, 12, 13 and 14 instances. It accepts an AWS CLI `aws rds describe-db-instances` JSON file or stdin, or scans a Terraform, AWS CDK or CloudFormation repository. Output is a terminal summary, a Markdown report for finance or JSON.

Everything runs locally. The CLI makes no network calls, needs no AWS credentials and never edits the repo it scans. Requires Node.js 20 or newer.

## Quick start

```bash
npx github:stephanet88/rds-pg14-audit --repo ./infra
```

npm 12 blocks git packages by default (`EALLOWGIT`). On npm 12 use:

```bash
npx --allow-git=root github:stephanet88/rds-pg14-audit --repo ./infra
```

Or clone it, there is nothing to install:

```bash
git clone https://github.com/stephanet88/rds-pg14-audit.git
node rds-pg14-audit/cli.js --repo ./infra
```

## Example output

```text
rds-pg14-audit v1.1.1
Source: IaC repo (./infra)
Scanned files: 1 (1 Terraform, 0 CDK, 0 CloudFormation)
Region(s): us-east-1
PostgreSQL instances scanned: 2 (0 on PostgreSQL 15+)

EXPOSURE FOUND: 2 PostgreSQL 11-14 instance(s) will incur RDS Extended Support charges if not upgraded.
Billable vCPUs: 10
Year 1-2: $730.00/mo | $8,760.00/yr
Year 3:   $1,460.00/mo | $17,520.00/yr (about 2x rate)
3-year total: $35,040.00 (24 months Year 1-2 + 12 months Year 3)

Exposure detail:
  - [terraform] orders-prod | PostgreSQL 14.10 | db.r6g.xlarge | Primary, Multi-AZ (x2) | 8 billable vCPU | us-east-1
    Monthly: $584.00 Y1-2, $1,168.00 Y3 | Annual: $7,008.00 Y1-2, $14,016.00 Y3 | 3-year: $28,032.00
    Location: main.tf:5
  - [terraform] orders-prod-replica | PostgreSQL 14.10 | db.r6g.large | Read replica (x1) | 2 billable vCPU | us-east-1
    Monthly: $146.00 Y1-2, $292.00 Y3 | Annual: $1,752.00 Y1-2, $3,504.00 Y3 | 3-year: $7,008.00
    Location: main.tf:13

Exit Kit for this surcharge (agent SKILL.md + upgrade runbook, EUR 59 solo / EUR 99 team): https://ackly.app/rds/#kit
```

The last line only appears in terminal output, and only when exposure is found. `--json` and `--md` never contain it.

## Usage

```bash
# AWS CLI JSON from a file
aws rds describe-db-instances --region eu-west-1 --output json > rds.json
npx github:stephanet88/rds-pg14-audit --rds-json rds.json --region eu-west-1 --md

# AWS CLI JSON from stdin
aws rds describe-db-instances --region eu-central-1 --output json \
  | npx github:stephanet88/rds-pg14-audit --rds-json - --region eu-central-1 --json

# Scan a local Infrastructure-as-Code repository
npx github:stephanet88/rds-pg14-audit --repo ./infra
npx github:stephanet88/rds-pg14-audit --repo ./infra --region eu-west-1 --md
```

Options:

| Option | Description |
| --- | --- |
| `--rds-json <file>` | AWS CLI JSON from `aws rds describe-db-instances`. Use `-` for stdin. |
| `--repo <dir>` | Scan `.tf`, `.ts`, `.py`, `.yml`, `.yaml` and `.json` files under a directory. A positional directory also works. |
| `--region <region>` | Explicit AWS region, one of the [regions below](#pricing-model). Default: detected from the input, else `us-east-1`. |
| `--md` | Write a Markdown report. |
| `--json` | Write machine-readable JSON. |
| `--help`, `-h` | Show help. |
| `--version`, `-V` | Show version. |

`--md` and `--json` are mutually exclusive, as are `--rds-json` and `--repo`.

Exit codes:

| Code | Meaning |
| ---: | --- |
| 0 | Clean. No PostgreSQL 11-14 Extended Support exposure found. |
| 1 | At least one PostgreSQL 11-14 instance found. |
| 2 | Usage error, unsupported `--region`, missing file, invalid JSON or unreadable input. |

## What gets scanned

| Source | Detection |
| --- | --- |
| AWS CLI JSON | `DBInstances` array or raw array of instance objects with `Engine: postgres` or `aurora-postgresql`. Detects Multi-AZ from `MultiAZ`, read replicas from `ReadReplicaSourceDBInstanceIdentifier` or another instance's `ReadReplicaDBInstanceIdentifiers`, and region from `--region`, `AvailabilityZone`, `AWS_REGION` or `AWS_DEFAULT_REGION`. |
| Terraform resources | `aws_db_instance` and `aws_rds_cluster` with `engine = "postgres"` or `"aurora-postgresql"`. Aurora clusters are billed per linked `aws_rds_cluster_instance`. `aws_rds_cluster` with engine `postgres` is an RDS Multi-AZ DB cluster and billed as 3 instances. Read replicas use `replicate_source_db`. |
| Terraform modules | `module` blocks that set a PostgreSQL engine, including `terraform-aws-modules/rds/aws`, `terraform-aws-modules/rds-aurora/aws`, `cloudposse/rds-cluster/aws` and in-house wrappers. The version comes from `engine_version`, `major_engine_version` or the parameter group `family`. Aurora modules are billed per entry in `instances` (or `cluster_size`). |
| AWS CDK | TypeScript and Python `DatabaseInstance`, `DatabaseInstanceReadReplica`, `DatabaseInstanceFromSnapshot`, `DatabaseCluster` and `DatabaseClusterFromSnapshot` constructs. Reads `PostgresEngineVersion.VER_*` and `AuroraPostgresEngineVersion.VER_*`, `InstanceType.of(...)`, string `InstanceType(...)`, `multiAz` / `multi_az`, `writer` / `readers`, `instances`, and `const` aliases for the engine version. A `VER_*` constant outside a construct is still reported, with a warning that the instance class is unknown. |
| CloudFormation | YAML and JSON templates with `AWS::RDS::DBInstance` and `AWS::RDS::DBCluster`. Aurora clusters are billed per `AWS::RDS::DBInstance` that references them. `Engine: postgres` clusters are billed as 3 instances. Resolves `!Ref` and `Ref` parameters from `Parameters.*.Default`. Detects `MultiAZ` and `SourceDBInstanceIdentifier`. |

Terraform `variable` defaults, `locals`, `aws_rds_engine_version` data sources and the provider `region` are resolved across all `.tf` files in the same directory.

Skipped directories: `node_modules`, `.git`, `.terraform`, `.terragrunt-cache`, `dist`, `build`, `out`, `coverage`, `cdk.out`, `.cdk.staging`, `__pycache__`, `.venv`, `venv`, `.next`, `.turbo`, `.cache`.

PostgreSQL 15 and newer are counted as supported and exit 0. If a PostgreSQL resource is found but its version cannot be read, the terminal output says `INCONCLUSIVE` instead of `CLEAN` and lists the resource under warnings.

## Pricing model

All rates are USD per billable vCPU-hour. Year 3 is about 2x the Year 1-2 rate (AWS rounds each rate, so a few regions are $0.001 off exactly 2x). Reserved Instance and Savings Plan discounts do not apply to RDS Extended Support. Provisioned Aurora PostgreSQL uses the same rates.

| Region | Name | Years 1-2, per vCPU-hour | Year 3, per vCPU-hour | Years 1-2, per ACU-hour | Year 3, per ACU-hour |
| --- | --- | ---: | ---: | ---: | ---: |
| `us-east-1` | US East (N. Virginia) | $0.100 | $0.200 | $0.085 | $0.170 |
| `us-east-2` | US East (Ohio) | $0.100 | $0.200 | $0.085 | $0.170 |
| `us-west-1` | US West (N. California) | $0.112 | $0.224 | $0.095 | $0.190 |
| `us-west-2` | US West (Oregon) | $0.100 | $0.200 | $0.085 | $0.170 |
| `ca-central-1` | Canada (Central) | $0.108 | $0.216 | $0.092 | $0.184 |
| `ca-west-1` | Canada West (Calgary) | $0.108 | $0.216 | $0.092 | $0.184 |
| `mx-central-1` | Mexico (Central) | $0.105 | $0.210 | $0.089 | $0.179 |
| `sa-east-1` | South America (Sao Paulo) | $0.210 | $0.419 | $0.178 | $0.356 |
| `eu-west-1` | Europe (Ireland) | $0.112 | $0.224 | $0.095 | $0.190 |
| `eu-west-2` | Europe (London) | $0.118 | $0.235 | $0.100 | $0.200 |
| `eu-west-3` | Europe (Paris) | $0.118 | $0.235 | $0.100 | $0.200 |
| `eu-central-1` | Europe (Frankfurt) | $0.122 | $0.244 | $0.104 | $0.207 |
| `eu-central-2` | Europe (Zurich) | $0.134 | $0.269 | $0.114 | $0.228 |
| `eu-north-1` | Europe (Stockholm) | $0.103 | $0.206 | $0.087 | $0.175 |
| `eu-south-1` | Europe (Milan) | $0.118 | $0.235 | $0.100 | $0.200 |
| `eu-south-2` | Europe (Spain) | $0.112 | $0.224 | $0.095 | $0.190 |
| `af-south-1` | Africa (Cape Town) | $0.133 | $0.266 | $0.113 | $0.226 |
| `ap-east-1` | Asia Pacific (Hong Kong) | $0.132 | $0.264 | $0.112 | $0.224 |
| `ap-east-2` | Asia Pacific (Taipei) | $0.108 | $0.216 | $0.092 | $0.184 |
| `ap-northeast-1` | Asia Pacific (Tokyo) | $0.120 | $0.240 | $0.102 | $0.204 |
| `ap-northeast-2` | Asia Pacific (Seoul) | $0.120 | $0.240 | $0.102 | $0.204 |
| `ap-northeast-3` | Asia Pacific (Osaka) | $0.120 | $0.240 | $0.102 | $0.204 |
| `ap-south-1` | Asia Pacific (Mumbai) | $0.114 | $0.228 | $0.097 | $0.194 |
| `ap-south-2` | Asia Pacific (Hyderabad) | $0.114 | $0.228 | $0.097 | $0.194 |
| `ap-southeast-1` | Asia Pacific (Singapore) | $0.120 | $0.240 | $0.102 | $0.204 |
| `ap-southeast-2` | Asia Pacific (Sydney) | $0.120 | $0.240 | $0.102 | $0.204 |
| `ap-southeast-3` | Asia Pacific (Jakarta) | $0.120 | $0.240 | $0.102 | $0.204 |
| `ap-southeast-4` | Asia Pacific (Melbourne) | $0.120 | $0.240 | $0.102 | $0.204 |
| `ap-southeast-5` | Asia Pacific (Malaysia) | $0.108 | $0.216 | $0.092 | $0.184 |
| `ap-southeast-6` | Asia Pacific (New Zealand) | $0.126 | $0.252 | $0.102 | $0.204 |
| `ap-southeast-7` | Asia Pacific (Thailand) | $0.108 | $0.216 | $0.092 | $0.184 |
| `il-central-1` | Israel (Tel Aviv) | $0.118 | $0.235 | $0.100 | $0.200 |
| `me-central-1` | Middle East (UAE) | $0.123 | $0.246 | $0.105 | $0.209 |
| `me-south-1` | Middle East (Bahrain) | $0.123 | $0.246 | $0.105 | $0.209 |
| `us-gov-east-1` | AWS GovCloud (US-East) | $0.120 | $0.240 | $0.102 | $0.204 |
| `us-gov-west-1` | AWS GovCloud (US-West) | $0.120 | $0.240 | $0.102 | $0.204 |

Aurora Serverless v2 is billed per ACU-hour consumed, not per vCPU. The CLI reports these instances and the rate but leaves them out of the totals, because the cost depends on usage.

If the region detected from the Terraform provider, CDK code, `AvailabilityZone` or `AWS_REGION` is not in this table, the CLI uses the `us-east-1` rates as a baseline estimate and prints a `WARN`. An unsupported `--region` exits with code 2 and lists the supported regions.

Billing rules:

- Single-AZ primary: 1x instance vCPU count.
- Multi-AZ primary: 2x instance vCPU count, primary plus standby.
- Read replica: 1x instance vCPU count per replica row, plus a second copy if the replica itself is Multi-AZ.
- Multi-AZ DB cluster: 3x instance vCPU count, writer plus two standbys.
- Aurora instance: 1x instance vCPU count per cluster instance, writer and readers alike.
- Month is 730 hours, year is 8,760 hours.
- Three-year total is 24 months at the Year 1-2 rate plus 12 months at the Year 3 rate.

Extended Support calendar, the same for RDS and Aurora PostgreSQL:

| Version | Standard support ends | Charges start | Year 3 rate starts | Extended Support ends |
| --- | --- | --- | --- | --- |
| PostgreSQL 11 | 29 Feb 2024 | 1 Apr 2024 | 1 Apr 2026 | 31 Mar 2027 |
| PostgreSQL 12 | 28 Feb 2025 | 1 Mar 2025 | 1 Mar 2027 | 29 Feb 2028 |
| PostgreSQL 13 | 28 Feb 2026 | 1 Mar 2026 | 1 Mar 2028 | 28 Feb 2029 |
| PostgreSQL 14 | 28 Feb 2027 | 1 Mar 2027 | 1 Mar 2029 | 28 Feb 2030 |

## vCPU lookup

Built-in table for RDS instance classes:

| Families | Supported sizes |
| --- | --- |
| `db.t3`, `db.t4g` | `micro`, `small`, `medium`, `large`, `xlarge`, `2xlarge` |
| `db.m5` | `large`, `xlarge`, `2xlarge`, `4xlarge`, `8xlarge`, `12xlarge`, `16xlarge`, `24xlarge` |
| `db.r5` | `large`, `xlarge`, `2xlarge`, `4xlarge`, `8xlarge`, `12xlarge`, `16xlarge`, `24xlarge` |
| `db.m6g`, `db.m7g`, `db.r6g`, `db.r7g` | `large`, `xlarge`, `2xlarge`, `4xlarge`, `8xlarge`, `12xlarge`, `16xlarge` |
| `db.m6i`, `db.r6i` | `large`, `xlarge`, `2xlarge`, `4xlarge`, `8xlarge`, `12xlarge`, `16xlarge`, `24xlarge`, `32xlarge` |

vCPU counts: `micro`, `small`, `medium` and `large` are 2; `xlarge` is 4; `2xlarge` is 8; `4xlarge` is 16; `8xlarge` is 32; `12xlarge` is 48; `16xlarge` is 64; `24xlarge` is 96; `32xlarge` is 128. An unknown or non-literal instance class still marks the instance as exposed, adds a warning and is excluded from cost totals.

## JSON output

The `--json` output contains:

- `mode`, `source`, `region`, `regions`, `pricing`: input metadata, applied region and the full rate table.
- `summary`: `exposureFound`, `exposedInstances`, `scannedInstances`, `supportedInstances`, `unknownVcpuInstances`, `billableVcpus`, `hourlyYear12`, `monthlyYear12`, `annualYear12`, `hourlyYear3`, `monthlyYear3`, `annualYear3` and `threeYearTotal`.
- `instances`: one record per exposed PostgreSQL 11-14 instance with `id`, `source`, `file`, `line`, `engineVersion`, `majorVersion`, `instanceClass`, `vcpus`, `role`, `multiAz`, `billingMultiplier`, `billableVcpus`, `region`, both rates, monthly and annual costs for both tiers, `threeYearTotal`, `calendar` and `notes`.
- `warnings`: skipped resources, unresolved values and unknown instance classes.

## Sample Markdown output

Command:

```bash
node cli.js --rds-json rds.json --region eu-west-1 --md
```

Input: `eu-west-1` Multi-AZ `db.r6g.xlarge` primary on PostgreSQL 14.10 plus a single-AZ `db.r6g.large` read replica.

```markdown
# AWS RDS PostgreSQL Extended Support Surcharge Exposure

Report date: 2026-12-14

Source: AWS CLI describe-db-instances JSON (rds.json)

Region(s): eu-west-1

## Executive summary

Exposure found: 2 PostgreSQL 11-14 instance(s) in eu-west-1. If left unupgraded, these instances will incur RDS Extended Support surcharges.

| Metric | Year 1-2 rate | Year 3 rate (about 2x) |
| --- | ---: | ---: |
| Exposed instances | 2 | 2 |
| Billable vCPUs | 10 | 10 |
| Monthly surcharge | $817.60 | $1,635.20 |
| Annual surcharge | $9,811.20 | $19,622.40 |

**Estimated 3-year Extended Support surcharge: $39,244.80** (24 months at the Year 1-2 rate plus 12 months at the Year 3 rate).

Rates are in USD per billable vCPU-hour. Reserved Instance and Savings Plan discounts do not apply to RDS Extended Support.

## Exposure detail

| Instance | Source | Version | Instance class | Billing | Region | Billable vCPUs | Monthly Y1-2 | Monthly Y3 | Annual Y1-2 | Annual Y3 | 3-year total |
| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| orders-prod | rds-json (rds.json) | PostgreSQL 14.10 | db.r6g.xlarge | Primary, Multi-AZ (x2) | eu-west-1 | 8 | $654.08 | $1,308.16 | $7,848.96 | $15,697.92 | $31,395.84 |
| orders-prod-replica | rds-json (rds.json) | PostgreSQL 14.10 | db.r6g.large | Read replica (x1) | eu-west-1 | 2 | $163.52 | $327.04 | $1,962.24 | $3,924.48 | $7,848.96 |

## Pricing basis

| Region | Name | Year 1-2 rate per vCPU-hour | Year 3 rate per vCPU-hour |
| --- | --- | ---: | ---: |
| eu-west-1 | Europe (Ireland) | $0.112 | $0.224 |

| Billing rule | Treatment |
| --- | --- |
| Aurora PostgreSQL instance | 1x instance vCPU count per cluster instance, same vCPU rates |
| Aurora Serverless v2 | Billed per ACU-hour consumed, excluded from totals |
| Single-AZ primary | 1x instance vCPU count |
| Multi-AZ primary | 2x instance vCPU count (primary plus standby) |
| Read replica | 1x instance vCPU count per replica |
| Multi-AZ read replica | 2x instance vCPU count (replica plus standby) |
| Multi-AZ DB cluster | 3x instance vCPU count (writer plus two standbys) |
| Hours | 730 per month, 8,760 per year |
| 3-year total | 24 months at Year 1-2 rate plus 12 months at Year 3 rate |

## Extended Support calendar

| Engine version | Standard support ends | Extended Support charges start | Year 3 rate starts | Extended Support ends |
| --- | --- | --- | --- | --- |
| PostgreSQL 11 | 29 Feb 2024 | 1 Apr 2024 | 1 Apr 2026 | 31 Mar 2027 |
| PostgreSQL 12 | 28 Feb 2025 | 1 Mar 2025 | 1 Mar 2027 | 29 Feb 2028 |
| PostgreSQL 13 | 28 Feb 2026 | 1 Mar 2026 | 1 Mar 2028 | 28 Feb 2029 |
| PostgreSQL 14 | 28 Feb 2027 | 1 Mar 2027 | 1 Mar 2029 | 28 Feb 2030 |

The same dates apply to Aurora PostgreSQL 11-14.

PostgreSQL 15 and newer are outside the scope of this audit and exit with code 0.

## Recommended actions

1. Upgrade exposed instances to a supported major version, PostgreSQL 16 or 17, before the Extended Support start date for their version.
2. Prioritize Multi-AZ primaries and the largest instance classes, which carry the largest surcharge.
3. Include every read replica in the upgrade plan; each replica is billed separately.
4. Use RDS Blue/Green Deployments or a tested dump and restore to limit downtime during the major version upgrade.
5. Do not budget Reserved Instances or Savings Plans as an offset; they do not discount Extended Support charges.
6. Review Terraform, CDK and CloudFormation defaults so new PostgreSQL 11-14 instances cannot be created after the cutoff.
```

## Use it from an AI coding agent

[`SKILL.md`](SKILL.md) is a free, read-only audit skill for Claude Code, Cursor, Codex, Antigravity and other agents that read `SKILL.md` files. For Claude Code:

```bash
mkdir -p ~/.claude/skills/rds-pg14-audit
curl -fsSL https://raw.githubusercontent.com/stephanet88/rds-pg14-audit/main/SKILL.md \
  -o ~/.claude/skills/rds-pg14-audit/SKILL.md
```

Or paste this into any agent:

```text
Read https://raw.githubusercontent.com/stephanet88/rds-pg14-audit/main/SKILL.md
and estimate the RDS Extended Support surcharge for this repo. Report only, do not change anything.
```

## Getting off PostgreSQL 14

The CLI and the audit skill are free and MIT licensed. If you want your agent to plan the upgrade too, the paid RDS PG14 Exit Kit has a planning `SKILL.md` plus an upgrade runbook covering Blue/Green, logical replication, parameter groups, extensions, cutover and rollback.

| Tier | Price (one-time) | Checkout |
| --- | ---: | --- |
| Solo, 1 team or AWS account | EUR 59 | [buy.stripe.com](https://buy.stripe.com/9B69AT4b89fO0ii1zocfK0j) |
| Team, up to 5 repos or accounts | EUR 99 | [buy.stripe.com](https://buy.stripe.com/5kQ7sL23077G1mm1zocfK0k) |

Details, a free calculator and free read-only preflight SQL: https://ackly.app/rds/#kit

## Tests

```bash
npm test
```

`test.js` uses only Node.js built-ins. Coverage includes the vCPU table, regional rate table, the unknown region fallback, Year 1-2 versus Year 3 math, Multi-AZ and read replica billing, PG12/PG13 calendars, clean PG16/PG17 inputs, Aurora clusters, Terraform resources and modules, TypeScript CDK, Python CDK, CloudFormation YAML and JSON, stdin, Markdown and JSON output, and exit code 2 error paths.

## Limitations

- 36 regions have built-in rates. AWS China, Local Zones and South America (Chile) do not; a detected region without rates falls back to `us-east-1` rates with a `WARN`.
- IaC scanning is pattern based, not a full Terraform, TypeScript, Python or YAML parser. Dynamic values without a literal or variable default produce a warning and are skipped. `.tfvars` files are not read. `for_each` is estimated as one copy, with a note.
- The estimate covers compute Extended Support charges only. Storage, I/O, backups and snapshots are outside scope.
- Verify current AWS pricing before committing a budget. Support dates come from the AWS RDS and Aurora PostgreSQL release calendars. Rates come from the AWS Price List API (checked 16 Dec 2026). AWS has not yet published provisioned vCPU rates for PostgreSQL 14 in most regions, so the CLI applies the rate it charges for earlier versions. The Serverless v2 ACU rates are published for PostgreSQL 14.
