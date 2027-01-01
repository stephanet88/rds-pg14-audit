# rds-pg14-audit

Zero-dependency Node.js CLI that estimates the AWS RDS PostgreSQL Extended Support surcharge for RDS and Aurora PostgreSQL 11, 12, 13 and 14 instances. It accepts an AWS CLI `aws rds describe-db-instances` JSON file or stdin, or scans a Terraform, AWS CDK or CloudFormation repository. Output is a terminal summary, a Markdown report for finance or JSON.

The amount still to pay is counted from a date you choose with `--as-of` (default: today, UTC) to the end of Extended Support in the AWS calendar. A month already begun counts by the days left in it. Everything runs locally. The CLI makes no network calls, needs no AWS credentials and never edits the repo it scans. Requires Node.js 20 or newer. Tested with Node.js 24.11.1 and npm 11.6.2.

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

The repo `./infra` holds one file, `main.tf`, with a `provider "aws"` block for `us-east-1` and two `aws_db_instance` resources on PostgreSQL 14.10: `orders-prod` (`db.r6g.xlarge`, Multi-AZ) and `orders-prod-replica` (`db.r6g.large`, read replica). The command is `node rds-pg14-audit/cli.js --repo ./infra --as-of 2027-01-01`:

```text
rds-pg14-audit v1.2.0
Source: IaC repo (./infra)
Scanned files: 1 (1 Terraform, 0 CDK, 0 CloudFormation)
Region(s): us-east-1
PostgreSQL instances scanned: 2 (0 on PostgreSQL 15+)

EXPOSURE FOUND: 2 PostgreSQL 11-14 instance(s) will incur RDS Extended Support charges if not upgraded.
Billable vCPUs: 10
Year 1-2: $730.00/mo | $8,760.00/yr
Year 3:   $1,460.00/mo | $17,520.00/yr (about 2x rate)
Still to pay until Extended Support ends (counted from 2027-01-01): $35,040.00

Exposure detail:
  - [terraform] orders-prod | PostgreSQL 14.10 | db.r6g.xlarge | Primary, Multi-AZ (x2) | 8 billable vCPU | us-east-1
    Monthly: $584.00 Y1-2, $1,168.00 Y3 | Annual: $7,008.00 Y1-2, $14,016.00 Y3 | Still to pay: $28,032.00
    Location: main.tf:5
  - [terraform] orders-prod-replica | PostgreSQL 14.10 | db.r6g.large | Read replica (x1) | 2 billable vCPU | us-east-1
    Monthly: $146.00 Y1-2, $292.00 Y3 | Annual: $1,752.00 Y1-2, $3,504.00 Y3 | Still to pay: $7,008.00
    Location: main.tf:13

Free calculator, and a written upgrade plan if you want one: https://ackly.app/rds/
```

The last line only appears in terminal output, and only when at least one PostgreSQL 11-14 instance is listed. `--json` and `--md` never contain it.

## Usage

```bash
# AWS CLI JSON from a file
aws rds describe-db-instances --region eu-west-1 --output json > rds.json
npx github:stephanet88/rds-pg14-audit --rds-json rds.json --region eu-west-1 --md

# Count what is still to pay from another date
node rds-pg14-audit/cli.js --rds-json rds.json --region eu-west-1 --as-of 2027-03-01 --md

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
| `--region <region>` | Explicit AWS region, one of the [regions below](#pricing-model). Default: detected from the input, else `us-east-1` with a warning. |
| `--as-of <YYYY-MM-DD>` | Count what is still to pay from this UTC date. Default: today. A date that is not a real calendar date exits with code 2. |
| `--md` | Write a Markdown report. |
| `--json` | Write machine-readable JSON. |
| `--help`, `-h` | Show help. |
| `--version`, `-V` | Show version. |

`--md` and `--json` are mutually exclusive, as are `--rds-json` and `--repo`.

Exit codes:

| Code | Meaning |
| ---: | --- |
| 0 | Clean. No PostgreSQL 11-14 Extended Support exposure found. |
| 1 | At least one PostgreSQL 11-14 instance found, including one whose Extended Support is switched off or has ended (look at it today), or a PostgreSQL 10 or older instance listed with a warning. |
| 2 | Usage error, unsupported `--region`, bad `--as-of` date, missing file, invalid `--rds-json` JSON or unreadable input. |
| 3 | Inconclusive. No exposure found, but a PostgreSQL resource could not be read and was skipped with `; skipped.` in warnings, so the result is not called clean. |

## What gets scanned

| Source | Detection |
| --- | --- |
| AWS CLI JSON | `DBInstances` array or raw array of instance objects with `Engine: postgres` or `aurora-postgresql`. Detects Multi-AZ from `MultiAZ`, read replicas from `ReadReplicaSourceDBInstanceIdentifier` or another instance's `ReadReplicaDBInstanceIdentifiers`, region from `--region`, `AvailabilityZone`, `AWS_REGION` or `AWS_DEFAULT_REGION`, and `EngineLifecycleSupport`. Rows with `Engine: postgres` and `DBClusterIdentifier` are labelled `Multi-AZ DB cluster member (x1)` and each row is counted once. |
| Terraform resources | `aws_db_instance` and `aws_rds_cluster` with `engine = "postgres"` or `"aurora-postgresql"`. Aurora clusters are billed per linked `aws_rds_cluster_instance`. `aws_rds_cluster` with engine `postgres` is an RDS Multi-AZ DB cluster and billed as 3 instances. Read replicas use `replicate_source_db`. Reads `engine_lifecycle_support` on instances, clusters and module calls; Aurora cluster members take it from their cluster. |
| Terraform modules | `module` blocks that set a PostgreSQL engine, including `terraform-aws-modules/rds/aws`, `terraform-aws-modules/rds-aurora/aws`, `cloudposse/rds-cluster/aws` and in-house wrappers. The version comes from `engine_version`, `major_engine_version` or the parameter group `family`. Aurora modules are billed per entry in `instances` (or `cluster_size`). |
| AWS CDK | TypeScript and Python `DatabaseInstance`, `DatabaseInstanceReadReplica`, `DatabaseInstanceFromSnapshot`, `DatabaseCluster` and `DatabaseClusterFromSnapshot` constructs. Reads `PostgresEngineVersion.VER_*` and `AuroraPostgresEngineVersion.VER_*`, `InstanceType.of(...)`, string `InstanceType(...)`, `multiAz` / `multi_az`, `writer` / `readers`, `instances`, `const` aliases for the engine version, and `engineLifecycleSupport` (TypeScript) or `engine_lifecycle_support` (Python) with either the string `open-source-rds-extended-support-disabled` or `EngineLifecycleSupport.OPEN_SOURCE_RDS_EXTENDED_SUPPORT_DISABLED`. On `DatabaseCluster` the property applies to all cluster members. AWS CDK documentation lists this property on `DatabaseInstanceProps`, `DatabaseInstanceReadReplicaProps`, `DatabaseInstanceFromSnapshotProps`, `DatabaseClusterProps` and `DatabaseClusterFromSnapshotProps`. L1 `CfnDBInstance` and `CfnDBCluster` constructs are not scanned. A `VER_*` constant outside a construct is still reported, with a warning that the instance class is unknown. |
| CloudFormation | YAML and JSON templates with `AWS::RDS::DBInstance` and `AWS::RDS::DBCluster`. Aurora clusters are billed per `AWS::RDS::DBInstance` that references them. `Engine: postgres` clusters are billed as 3 instances. Resolves `!Ref` and `Ref` parameters from `Parameters.*.Default`. Reads `EngineLifecycleSupport` on instances and clusters; Aurora cluster members take it from their cluster. Detects `MultiAZ` and `SourceDBInstanceIdentifier`. `!Sub` / `Fn::Sub` on `EngineVersion` is not resolved, so that resource is skipped with a warning and the run is inconclusive. |

Terraform `variable` defaults, `locals`, `aws_rds_engine_version` data sources and the provider `region` are resolved across all `.tf` files in the same directory.

Skipped directories: `node_modules`, `.git`, `.terraform`, `.terragrunt-cache`, `dist`, `build`, `out`, `coverage`, `cdk.out`, `.cdk.staging`, `__pycache__`, `.venv`, `venv`, `.next`, `.turbo`, `.cache`.

PostgreSQL 15 and newer are counted as supported and exit 0. If a PostgreSQL resource is found but its version cannot be read, the output says `INCONCLUSIVE` instead of `CLEAN`, lists the resource under warnings and exits with code 3. A `.json` file in `--repo` that contains `AWS::RDS` or `AWSTemplateFormatVersion` and cannot be parsed gives a warning ending in `; skipped.` and is never called clean.

PostgreSQL 10 and older are listed, with a warning, and left out of every money sum. PostgreSQL 15 and newer are outside scope.

## Pricing model

All rates are USD per billable vCPU-hour, unless marked ACU-hour. Year 3 is about 2x the Year 1-2 rate. AWS rounds each rate, so a few regions are $0.001 off exactly 2x. The AWS RDS for PostgreSQL pricing page says Reserved Instance discounts are not applicable to RDS Extended Support charges: https://aws.amazon.com/rds/postgresql/pricing/ (FAQ, checked 1 January 2027). Provisioned Aurora PostgreSQL uses the same vCPU rates as RDS PostgreSQL.

| Region | Name | Years 1-2, per vCPU-hour | Year 3, per vCPU-hour | Years 1-2, per ACU-hour | Year 3, per ACU-hour |
| --- | --- | ---: | ---: | ---: | ---: |
| `us-east-1` | US East (N. Virginia) | $0.100 | $0.200 | $0.085 | $0.170 |
| `us-east-2` | US East (Ohio) | $0.100 | $0.200 | $0.085 | $0.170 |
| `us-west-1` | US West (N. California) | $0.112 | $0.224 | $0.095 | $0.190 |
| `us-west-2` | US West (Oregon) | $0.100 | $0.200 | $0.085 | $0.170 |
| `us-west-2-lax-1` | US West (Los Angeles) | $0.120 | $0.240 | $0.102 | $0.204 |
| `ca-central-1` | Canada (Central) | $0.108 | $0.216 | $0.092 | $0.184 |
| `ca-west-1` | Canada West (Calgary) | $0.108 | $0.216 | $0.092 | $0.184 |
| `mx-central-1` | Mexico (Central) | $0.105 | $0.210 | $0.089 | $0.179 |
| `sa-east-1` | South America (Sao Paulo) | $0.210 | $0.419 | $0.178 | $0.356 |
| `sa-west-1` | South America (Chile) | $0.110 | $0.220 | $0.0935 | $0.187 |
| `eu-west-1` | Europe (Ireland) | $0.112 | $0.224 | $0.095 | $0.190 |
| `eu-west-2` | Europe (London) | $0.118 | $0.235 | $0.100 | $0.200 |
| `eu-west-3` | Europe (Paris) | $0.118 | $0.235 | $0.100 | $0.200 |
| `eu-central-1` | Europe (Frankfurt) | $0.122 | $0.244 | $0.104 | $0.207 |
| `eu-central-2` | Europe (Zurich) | $0.134 | $0.269 | $0.114 | $0.228 |
| `eu-central-1-ist-1` | Turkey (Istanbul) | $0.128 | $0.256 | n/a | n/a |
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
| `ap-southeast-1-han-1` | Vietnam (Hanoi) | $0.120 | $0.240 | n/a | n/a |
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

Notes on the table:
- Rates come from the AWS Price List API, AmazonRDS offer for each region, publication date 18 December 2026, checked 1 January 2027.
- AWS has published provisioned vCPU Extended Support rates for PostgreSQL 14 only in `ap-southeast-6` (New Zealand), $0.126 Years 1-2 and $0.252 Year 3. In the other 39 regions the table uses the rate AWS publishes for PostgreSQL 11-13, which is the same rate for RDS and Aurora PostgreSQL.
- Serverless v2 ACU rates: the ACU columns are the published Aurora Serverless v2 Extended Support rates. PostgreSQL 14 ACU rates are published in 31 of the 36 original AWS regions; they are not published for `mx-central-1`, `ap-east-2`, `ap-southeast-5`, `ap-southeast-6` or `ap-southeast-7`, where the table uses the PostgreSQL 13 ACU rate. No ACU rate is published for `eu-central-1-ist-1` or `ap-southeast-1-han-1`, shown as n/a.
- AWS China regions are not covered.

Aurora Serverless v2 is billed per ACU-hour consumed, not per vCPU. The CLI reports these instances and the ACU rate but leaves them out of the money totals, because the cost depends on usage.

Billing rules:

- Single-AZ primary: 1x instance vCPU count.
- Multi-AZ primary: 2x instance vCPU count, primary plus standby.
- Read replica: 1x instance vCPU count per replica row, plus a second copy if the replica itself is Multi-AZ.
- Multi-AZ DB cluster: 3x instance vCPU count, writer plus two read standbys.
- Multi-AZ DB cluster member row in `aws rds describe-db-instances` JSON: 1x instance vCPU count per row (AWS lists the writer and the two readers as separate DB instances).
- Aurora instance: 1x instance vCPU count per cluster instance, writer and readers alike.
- Extended Support switched off: the instance is listed, counted in `extendedSupportOff` and left out of every money sum.
- Month is 730 hours, year is 8,760 hours.
- Still to pay is counted from `--as-of` (or from the start of charges, if later) to the end of Extended Support: months at the Year 1-2 rate plus months at the Year 3 rate. A month already begun counts by the days left in it over the days in that calendar month.

When an instance has `EngineLifecycleSupport` set to `open-source-rds-extended-support-disabled` (RDS JSON), `engine_lifecycle_support = "open-source-rds-extended-support-disabled"` (Terraform, instances and clusters), `EngineLifecycleSupport` (CloudFormation) or `engineLifecycleSupport` / `engine_lifecycle_support` (CDK), the output prints one note: Extended Support is switched off here. AWS schedules a required major upgrade instead, with downtime. If that upgrade fails, AWS switches Extended Support on and the charges start.

Extended Support calendar, the same for RDS and Aurora PostgreSQL:

| Version | Standard support ends | Charges start | Year 3 rate starts | Extended Support ends |
| --- | --- | --- | --- | --- |
| PostgreSQL 11 | 29 Feb 2024 | 1 Apr 2024 | 1 Apr 2026 | 31 Mar 2027 |
| PostgreSQL 12 | 28 Feb 2025 | 1 Mar 2025 | 1 Mar 2027 | 29 Feb 2028 |
| PostgreSQL 13 | 28 Feb 2026 | 1 Mar 2026 | 1 Mar 2028 | 28 Feb 2029 |
| PostgreSQL 14 | 28 Feb 2027 | 1 Mar 2027 | 1 Mar 2029 | 28 Feb 2030 |

A version whose Extended Support has ended by the `--as-of` date costs 0, is listed with a note that AWS no longer offers it there and that the instance should be looked at today, and is not called `will incur`.

If a region is detected from the provider, CDK code, CloudFormation, `AvailabilityZone`, `AWS_REGION` or `AWS_DEFAULT_REGION` and is not in the table, the CLI uses `us-east-1` rates as a baseline estimate and prints a `WARN`. An unsupported `--region` exits with code 2 and lists the supported regions. If no region is found anywhere for a priced finding, the CLI prints `WARN: no region found, us-east-1 prices used, give --region` once per run.

## vCPU lookup

The static map covers 316 RDS PostgreSQL instance classes from the AWS Price List API files of all AWS regions (publication 18 December 2026), written by family in `VCPU_FAMILIES`. Families include t1, t2, t3, t4g, m1 to m9g, r3 to r9g, x2g, x2idn and x2iedn. An unknown or non-literal instance class still marks the instance as listed, adds a warning and is excluded from money totals.

If `multi_az` / `multiAz` is present but cannot be read as a literal boolean (a Terraform variable without a default, a CDK prop, a CloudFormation `!Ref` without a default), the instance is priced as one Single-AZ instance and a warning names the resource and says the real price is double if Multi-AZ is on. This applies to Terraform, CDK TypeScript, CDK Python and CloudFormation.

A Terraform `count` is capped at 1000; a count above 1000 prints a warning. A `for_each` is estimated as one copy with a note.

## JSON output

The `--json` output contains:

- `tool`, `version`, `generatedAt`, `asOf`, `mode`, `source`, `region`, `regions`, `currency`, `pricing`: input metadata, the as-of date and the applied region with the full rate table for 40 regions.
- `summary`: `asOf`, `exposureFound`, `exposedInstances`, `pricedInstances`, `unpricedInstances`, `extendedSupportOff`, `incurringInstances`, `endedInstances`, `scannedInstances`, `supportedInstances`, `unknownVcpuInstances`, `billableVcpus`, `hourlyYear12`, `monthlyYear12`, `annualYear12`, `hourlyYear3`, `monthlyYear3`, `annualYear3` and `remainingTotal`. `pricedInstances` counts findings included in the money sums. `unpricedInstances` counts findings without a price (unknown instance class, Aurora Serverless v2, PostgreSQL 10 or older). `extendedSupportOff` counts findings with Extended Support switched off. If `pricedInstances` is 0, all money fields in `summary` are null.
- `instances`: one record per listed PostgreSQL 11-14 (or older) instance with `id`, `source`, `file`, `line`, `engine`, `engineVersion`, `majorVersion`, `instanceClass`, `vcpus`, `role`, `multiAz`, `billingMode`, `billingMultiplier`, `billableVcpus`, `region`, `ratePerVcpuHourYear12`, `ratePerVcpuHourYear3`, `hourlyYear12`, `monthlyYear12`, `annualYear12`, `hourlyYear3`, `monthlyYear3`, `annualYear3`, `chargesStart`, `chargesEnd`, `monthsYear12`, `monthsYear3`, `remainingTotal`, `extendedSupportOff`, `ended`, `calendar` and `notes`.
- `warnings`: skipped resources, unresolved values, unknown instance classes, unreadable Multi-AZ flags, unknown regions and counts above the cap.

If some listed instances have no price, the total line says how many were left out, for example `(1 instance(s) left out, no price for them)`. If no listed instance has a price, the terminal and Markdown output print `not known, see below` instead of a zero amount.

## Sample Markdown output

Command:

```bash
node cli.js --rds-json rds.json --region eu-west-1 --as-of 2027-01-01 --md
```

Input: `eu-west-1` Multi-AZ `db.r6g.xlarge` primary on PostgreSQL 14.10 plus a single-AZ `db.r6g.large` read replica.

```markdown
# AWS RDS PostgreSQL Extended Support Surcharge Exposure

Report date: 2027-01-01

As of: 2027-01-01

Source: AWS CLI describe-db-instances JSON (rds.json)

Region(s): eu-west-1

## Executive summary

Exposure found: 2 PostgreSQL 11-14 instance(s) in eu-west-1. If left unupgraded, these instances will incur RDS Extended Support surcharges.

| Metric | Year 1-2 rate | Year 3 rate (about 2x) |
| --- | ---: | ---: |
| Exposed instances | 2 | 2 |
| Priced instances | 2 | 2 |
| Unpriced instances | 0 | 0 |
| Billable vCPUs | 10 | 10 |
| Monthly surcharge | $817.60 | $1,635.20 |
| Annual surcharge | $9,811.20 | $19,622.40 |

**Still to pay until Extended Support ends (counted from 2027-01-01): $39,244.80**

Rates are in USD per billable vCPU-hour. Reserved Instance discounts do not apply to RDS Extended Support.

## Exposure detail

| Instance | Source | Version | Instance class | Billing | Region | Billable vCPUs | Monthly Y1-2 | Monthly Y3 | Annual Y1-2 | Annual Y3 | Still to pay |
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
| Multi-AZ DB cluster | 3x instance vCPU count (writer plus two read standbys) |
| Multi-AZ DB cluster member (JSON) | 1x instance vCPU count per DB instance row |
| Extended Support switched off | Listed, not included in any money sum |
| Hours | 730 per month, 8,760 per year |
| Remaining total | Months at the Year 1-2 rate plus months at the Year 3 rate from the as-of date until Extended Support ends; a month already begun counts by days left |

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
5. Reserved Instance discounts do not apply to RDS Extended Support charges (https://aws.amazon.com/rds/postgresql/pricing/).
6. Review Terraform, CDK and CloudFormation defaults so new PostgreSQL 11-14 instances cannot be created after the cutoff.
```

## Use it from an AI coding agent

[`SKILL.md`](SKILL.md) is a free, read-only audit skill for Claude Code, Cursor, Codex, Antigravity and other agents that read `SKILL.md` files. It is pinned to the v1.2.0 commit. For Claude Code:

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

The CLI and the audit skill are free and MIT licensed. There is also a free calculator and a read-only preflight SQL file at https://ackly.app/rds/

If you want the upgrade plan written for you, I do that for EUR 500. You send me the output, your AWS access stays with you. Questions first: hello@ackly.app

## Tests

```bash
npm test
```

`test.js` uses only Node.js built-ins. Coverage includes the vCPU table, regional rate table (40 regions), the unknown region fallback and the no-region warning, Year 1-2 versus Year 3 math, Multi-AZ and read replica billing, PG12/PG13 calendars, clean PG16/PG17 inputs, Aurora clusters, Terraform resources and modules, TypeScript CDK, Python CDK, CloudFormation YAML and JSON, stdin, Markdown and JSON output, exit codes 0 to 3, plus the v1.2.0 repairs: `--as-of` month counting and ended versions, unpriced totals, Extended Support switched off in all four sources, Multi-AZ DB cluster members, unreadable Multi-AZ warnings, pending upgrades, count cap, PostgreSQL 10 and older, broken CloudFormation JSON in a repo, and the README checks.

## Limitations

- 40 regions have built-in rates. AWS China regions, other Local Zones and other regions not listed above do not; a detected region without rates falls back to `us-east-1` rates with a `WARN`. A finding with no detected region uses `us-east-1` rates with a `WARN: no region found, us-east-1 prices used, give --region`.
- IaC scanning is pattern based, not a full Terraform, TypeScript, Python or YAML parser. An unresolved `engine_version` produces a warning ending in `; skipped.` and exit code 3. `.tfvars` files are not read. `for_each` is estimated as one copy, with a note. `count` above 1000 is capped at 1000 with a warning. `!Sub` / `Fn::Sub` on `EngineVersion` is not resolved and is skipped with a warning. L1 CDK `CfnDBInstance` and `CfnDBCluster` constructs are not scanned.
- The estimate covers compute Extended Support charges only. Storage, I/O, backups and snapshots are outside scope.
- Verify current AWS pricing before committing a budget. Support dates come from the AWS RDS and Aurora PostgreSQL release calendars. Rates come from the AWS Price List API (publication 18 December 2026, checked 1 January 2027).
