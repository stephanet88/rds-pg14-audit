#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TOOL = 'rds-pg14-audit';
const VERSION = '1.2.0';
const HOURS_PER_MONTH = 730;
const HOURS_PER_YEAR = 8760;
const EXT_SUPPORT_OFF = 'open-source-rds-extended-support-disabled';
const EXT_SUPPORT_OFF_NOTE =
  'Extended Support is switched off here. AWS schedules a required major upgrade instead, with downtime. If that upgrade fails, AWS switches Extended Support on and the charges start.';

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

// USD per billable vCPU-hour, same rate for RDS and provisioned Aurora PostgreSQL.
// Year 3 is about 2x the Year 1-2 rate (AWS rounds some regions). Aurora Serverless v2 is billed per
// ACU-hour instead. Source: AWS Price List API, AmazonRDS offer, 2026-12-15.
const PRICING = {
  'us-east-1': {
    label: 'US East (N. Virginia)',
    ratePerVcpuHourYear12: 0.100,
    ratePerVcpuHourYear3: 0.200,
    ratePerAcuHourYear12: 0.085,
    ratePerAcuHourYear3: 0.170,
  },
  'us-east-2': {
    label: 'US East (Ohio)',
    ratePerVcpuHourYear12: 0.100,
    ratePerVcpuHourYear3: 0.200,
    ratePerAcuHourYear12: 0.085,
    ratePerAcuHourYear3: 0.170,
  },
  'us-west-1': {
    label: 'US West (N. California)',
    ratePerVcpuHourYear12: 0.112,
    ratePerVcpuHourYear3: 0.224,
    ratePerAcuHourYear12: 0.095,
    ratePerAcuHourYear3: 0.190,
  },
  'us-west-2': {
    label: 'US West (Oregon)',
    ratePerVcpuHourYear12: 0.100,
    ratePerVcpuHourYear3: 0.200,
    ratePerAcuHourYear12: 0.085,
    ratePerAcuHourYear3: 0.170,
  },
  'us-west-2-lax-1': {
    label: 'US West (Los Angeles)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ca-central-1': {
    label: 'Canada (Central)',
    ratePerVcpuHourYear12: 0.108,
    ratePerVcpuHourYear3: 0.216,
    ratePerAcuHourYear12: 0.092,
    ratePerAcuHourYear3: 0.184,
  },
  'ca-west-1': {
    label: 'Canada West (Calgary)',
    ratePerVcpuHourYear12: 0.108,
    ratePerVcpuHourYear3: 0.216,
    ratePerAcuHourYear12: 0.092,
    ratePerAcuHourYear3: 0.184,
  },
  'mx-central-1': {
    label: 'Mexico (Central)',
    ratePerVcpuHourYear12: 0.105,
    ratePerVcpuHourYear3: 0.210,
    ratePerAcuHourYear12: 0.089,
    ratePerAcuHourYear3: 0.179,
  },
  'sa-east-1': {
    label: 'South America (Sao Paulo)',
    ratePerVcpuHourYear12: 0.210,
    ratePerVcpuHourYear3: 0.419,
    ratePerAcuHourYear12: 0.178,
    ratePerAcuHourYear3: 0.356,
  },
  'sa-west-1': {
    label: 'South America (Chile)',
    ratePerVcpuHourYear12: 0.110,
    ratePerVcpuHourYear3: 0.220,
    ratePerAcuHourYear12: 0.0935,
    ratePerAcuHourYear3: 0.187,
  },
  'eu-west-1': {
    label: 'Europe (Ireland)',
    ratePerVcpuHourYear12: 0.112,
    ratePerVcpuHourYear3: 0.224,
    ratePerAcuHourYear12: 0.095,
    ratePerAcuHourYear3: 0.190,
  },
  'eu-west-2': {
    label: 'Europe (London)',
    ratePerVcpuHourYear12: 0.118,
    ratePerVcpuHourYear3: 0.235,
    ratePerAcuHourYear12: 0.100,
    ratePerAcuHourYear3: 0.200,
  },
  'eu-west-3': {
    label: 'Europe (Paris)',
    ratePerVcpuHourYear12: 0.118,
    ratePerVcpuHourYear3: 0.235,
    ratePerAcuHourYear12: 0.100,
    ratePerAcuHourYear3: 0.200,
  },
  'eu-central-1': {
    label: 'Europe (Frankfurt)',
    ratePerVcpuHourYear12: 0.122,
    ratePerVcpuHourYear3: 0.244,
    ratePerAcuHourYear12: 0.104,
    ratePerAcuHourYear3: 0.207,
  },
  'eu-central-2': {
    label: 'Europe (Zurich)',
    ratePerVcpuHourYear12: 0.134,
    ratePerVcpuHourYear3: 0.269,
    ratePerAcuHourYear12: 0.114,
    ratePerAcuHourYear3: 0.228,
  },
  'eu-central-1-ist-1': {
    label: 'Turkey (Istanbul)',
    ratePerVcpuHourYear12: 0.128,
    ratePerVcpuHourYear3: 0.256,
    ratePerAcuHourYear12: null,
    ratePerAcuHourYear3: null,
  },
  'eu-north-1': {
    label: 'Europe (Stockholm)',
    ratePerVcpuHourYear12: 0.103,
    ratePerVcpuHourYear3: 0.206,
    ratePerAcuHourYear12: 0.087,
    ratePerAcuHourYear3: 0.175,
  },
  'eu-south-1': {
    label: 'Europe (Milan)',
    ratePerVcpuHourYear12: 0.118,
    ratePerVcpuHourYear3: 0.235,
    ratePerAcuHourYear12: 0.100,
    ratePerAcuHourYear3: 0.200,
  },
  'eu-south-2': {
    label: 'Europe (Spain)',
    ratePerVcpuHourYear12: 0.112,
    ratePerVcpuHourYear3: 0.224,
    ratePerAcuHourYear12: 0.095,
    ratePerAcuHourYear3: 0.190,
  },
  'af-south-1': {
    label: 'Africa (Cape Town)',
    ratePerVcpuHourYear12: 0.133,
    ratePerVcpuHourYear3: 0.266,
    ratePerAcuHourYear12: 0.113,
    ratePerAcuHourYear3: 0.226,
  },
  'ap-east-1': {
    label: 'Asia Pacific (Hong Kong)',
    ratePerVcpuHourYear12: 0.132,
    ratePerVcpuHourYear3: 0.264,
    ratePerAcuHourYear12: 0.112,
    ratePerAcuHourYear3: 0.224,
  },
  'ap-east-2': {
    label: 'Asia Pacific (Taipei)',
    ratePerVcpuHourYear12: 0.108,
    ratePerVcpuHourYear3: 0.216,
    ratePerAcuHourYear12: 0.092,
    ratePerAcuHourYear3: 0.184,
  },
  'ap-northeast-1': {
    label: 'Asia Pacific (Tokyo)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ap-northeast-2': {
    label: 'Asia Pacific (Seoul)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ap-northeast-3': {
    label: 'Asia Pacific (Osaka)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ap-south-1': {
    label: 'Asia Pacific (Mumbai)',
    ratePerVcpuHourYear12: 0.114,
    ratePerVcpuHourYear3: 0.228,
    ratePerAcuHourYear12: 0.097,
    ratePerAcuHourYear3: 0.194,
  },
  'ap-south-2': {
    label: 'Asia Pacific (Hyderabad)',
    ratePerVcpuHourYear12: 0.114,
    ratePerVcpuHourYear3: 0.228,
    ratePerAcuHourYear12: 0.097,
    ratePerAcuHourYear3: 0.194,
  },
  'ap-southeast-1': {
    label: 'Asia Pacific (Singapore)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ap-southeast-1-han-1': {
    label: 'Vietnam (Hanoi)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: null,
    ratePerAcuHourYear3: null,
  },
  'ap-southeast-2': {
    label: 'Asia Pacific (Sydney)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ap-southeast-3': {
    label: 'Asia Pacific (Jakarta)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ap-southeast-4': {
    label: 'Asia Pacific (Melbourne)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ap-southeast-5': {
    label: 'Asia Pacific (Malaysia)',
    ratePerVcpuHourYear12: 0.108,
    ratePerVcpuHourYear3: 0.216,
    ratePerAcuHourYear12: 0.092,
    ratePerAcuHourYear3: 0.184,
  },
  'ap-southeast-6': {
    label: 'Asia Pacific (New Zealand)',
    ratePerVcpuHourYear12: 0.126,
    ratePerVcpuHourYear3: 0.252,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'ap-southeast-7': {
    label: 'Asia Pacific (Thailand)',
    ratePerVcpuHourYear12: 0.108,
    ratePerVcpuHourYear3: 0.216,
    ratePerAcuHourYear12: 0.092,
    ratePerAcuHourYear3: 0.184,
  },
  'il-central-1': {
    label: 'Israel (Tel Aviv)',
    ratePerVcpuHourYear12: 0.118,
    ratePerVcpuHourYear3: 0.235,
    ratePerAcuHourYear12: 0.100,
    ratePerAcuHourYear3: 0.200,
  },
  'me-central-1': {
    label: 'Middle East (UAE)',
    ratePerVcpuHourYear12: 0.123,
    ratePerVcpuHourYear3: 0.246,
    ratePerAcuHourYear12: 0.105,
    ratePerAcuHourYear3: 0.209,
  },
  'me-south-1': {
    label: 'Middle East (Bahrain)',
    ratePerVcpuHourYear12: 0.123,
    ratePerVcpuHourYear3: 0.246,
    ratePerAcuHourYear12: 0.105,
    ratePerAcuHourYear3: 0.209,
  },
  'us-gov-east-1': {
    label: 'AWS GovCloud (US-East)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
  'us-gov-west-1': {
    label: 'AWS GovCloud (US-West)',
    ratePerVcpuHourYear12: 0.120,
    ratePerVcpuHourYear3: 0.240,
    ratePerAcuHourYear12: 0.102,
    ratePerAcuHourYear3: 0.204,
  },
};

const SUPPORTED_REGIONS = Object.keys(PRICING);

// AWS publishes the same dates for RDS and Aurora PostgreSQL 11-14.
const CALENDAR = {
  11: {
    standardSupportEnds: '2024-02-29',
    extendedSupportStarts: '2024-04-01',
    year3Starts: '2026-04-01',
    extendedSupportEnds: '2027-03-31',
  },
  12: {
    standardSupportEnds: '2025-02-28',
    extendedSupportStarts: '2025-03-01',
    year3Starts: '2027-03-01',
    extendedSupportEnds: '2028-02-29',
  },
  13: {
    standardSupportEnds: '2026-02-28',
    extendedSupportStarts: '2026-03-01',
    year3Starts: '2028-03-01',
    extendedSupportEnds: '2029-02-28',
  },
  14: {
    standardSupportEnds: '2027-02-28',
    extendedSupportStarts: '2027-03-01',
    year3Starts: '2029-03-01',
    extendedSupportEnds: '2030-02-28',
  },
};

// AWS Price List API, AmazonRDS index.csv for all 40 region files (18 Dec 2026): size:vCPU by family.
const VCPU_FAMILIES = {
  c6gd: 'medium:1 large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64',
  m1: 'small:1 medium:1 large:2 xlarge:4',
  m2: 'xlarge:2 2xlarge:4 4xlarge:8',
  m3: 'medium:1 large:2 xlarge:4 2xlarge:8',
  m4: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 10xlarge:40 16xlarge:64',
  m5: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96',
  m5d: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96',
  m6g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64',
  m6gd: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64',
  m6i: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 32xlarge:128',
  m6id: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 32xlarge:128',
  m6idn: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 32xlarge:128',
  m6in: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 32xlarge:128',
  m7g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64',
  m7i: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  m8a: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  m8g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  m8gd: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  m9g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  r3: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32',
  r4: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 16xlarge:64',
  r5: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96',
  r5b: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96',
  r5d: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96',
  r6g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64',
  r6gd: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64',
  r6i: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 32xlarge:128',
  r6id: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 32xlarge:128',
  r6idn: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 32xlarge:128',
  r6in: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 32xlarge:128',
  r7g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64',
  r7i: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  r8a: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  r8g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  r8gd: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  r9g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64 24xlarge:96 48xlarge:192',
  t1: 'micro:1',
  t2: 'micro:1 small:1 medium:2 large:2 xlarge:4 2xlarge:8',
  t3: 'micro:2 small:2 medium:2 large:2 xlarge:4 2xlarge:8',
  t4g: 'micro:2 small:2 medium:2 large:2 xlarge:4 2xlarge:8',
  x2g: 'large:2 xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 12xlarge:48 16xlarge:64',
  x2idn: '16xlarge:64 24xlarge:96 32xlarge:128',
  x2iedn: 'xlarge:4 2xlarge:8 4xlarge:16 8xlarge:32 16xlarge:64 24xlarge:96 32xlarge:128',
};

const VCPU_TABLE = {};
for (const [family, spec] of Object.entries(VCPU_FAMILIES)) {
  for (const pair of spec.split(' ')) {
    const [size, vcpus] = pair.split(':');
    VCPU_TABLE[`db.${family}.${size}`] = Number(vcpus);
  }
}

const CFN_INSTANCE_KEYS = new Set([
  'Engine',
  'EngineVersion',
  'DBInstanceClass',
  'DBClusterInstanceClass',
  'MultiAZ',
  'SourceDBInstanceIdentifier',
  'DBInstanceIdentifier',
  'DBClusterIdentifier',
  'EngineLifecycleSupport',
]);

const USAGE = `rds-pg14-audit v${VERSION}

Usage:
  rds-pg14-audit --rds-json <file|-> [--region <aws-region>] [--as-of YYYY-MM-DD] [--md | --json]
  rds-pg14-audit --repo <dir> [--region <aws-region>] [--as-of YYYY-MM-DD] [--md | --json]
  rds-pg14-audit <repo-dir> [--region <aws-region>] [--as-of YYYY-MM-DD] [--md | --json]

Options:
  --rds-json <file>   AWS CLI JSON from: aws rds describe-db-instances --output json
                      Use - to read from stdin.
  --repo <dir>        Scan Terraform (.tf), AWS CDK (.ts/.py) and CloudFormation
                      (.yml/.yaml/.json) files under a directory.
  --region <region>   Explicit AWS region, see the list below. Default: detected
                      from the input, else us-east-1 with a WARN. A detected
                      region without built-in rates uses us-east-1 rates with a WARN.
  --as-of <date>      Count what is still to pay from YYYY-MM-DD (UTC). Default: today.
  --md                Write a Markdown report for finance and management.
  --json              Write machine-readable JSON.
  -h, --help          Show this help.
  -V, --version       Show version.

Exit codes:
  0  No PostgreSQL 11-14 Extended Support exposure found
  1  PostgreSQL 11-14 Extended Support exposure found
  2  Usage error, unsupported region or unreadable input
  3  Inconclusive: no exposure found, but some PostgreSQL resources could not be read

Pricing (USD per billable vCPU-hour):
${SUPPORTED_REGIONS.map(
  (r) => `  ${r.padEnd(14)} : ${fmtRate(PRICING[r].ratePerVcpuHourYear12)} Years 1-2 | ${fmtRate(PRICING[r].ratePerVcpuHourYear3)} Year 3`
).join('\n')}

Aurora PostgreSQL uses the same vCPU rates, 1x per cluster instance.
Aurora Serverless v2 is billed per ACU-hour and is excluded from totals.
Multi-AZ doubles billable vCPUs. Read replicas are billed 1-for-1.
Reserved Instance discounts do not apply to RDS Extended Support.`;

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round4(n) {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

function fmtUsd(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  const sign = n < 0 ? '-' : '';
  const fixed = Math.abs(n).toFixed(2);
  const [whole, cents] = fixed.split('.');
  return `${sign}$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${cents}`;
}

function fmtRate(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  return `$${n.toFixed(3)}`;
}

function fmtInt(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fmtDate(iso) {
  if (!iso) return 'unknown';
  const parts = String(iso).split('-').map(Number);
  if (parts.length !== 3 || parts.some((p) => !Number.isFinite(p))) return String(iso);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${parts[2]} ${months[parts[1] - 1]} ${parts[0]}`;
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function parseIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
  const [y, m, d] = String(value).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return { y, m, d, t: dt.getTime() };
}

// Whole calendar months from `from` to `to` inclusive; a month already begun counts by days left in it.
function countMonths(from, to, year3Starts) {
  const s = parseIsoDate(from);
  const e = parseIsoDate(to);
  const y3 = parseIsoDate(year3Starts);
  if (!s || !e || !y3 || s.t > e.t) return { months12: 0, months3: 0 };
  let months12 = 0;
  let months3 = 0;
  let y = s.y;
  let m = s.m;
  while (y < e.y || (y === e.y && m <= e.m)) {
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let part = 1;
    if (y === s.y && m === s.m) {
      const left = daysInMonth - s.d + 1;
      if (left < daysInMonth) part = left / daysInMonth;
    }
    if (Date.UTC(y, m - 1, 1) >= y3.t) months3 += part;
    else months12 += part;
    m += 1;
    if (m === 13) {
      m = 1;
      y += 1;
    }
  }
  return { months12, months3 };
}

function mdCell(value) {
  return String(value == null ? '' : value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function parseMajorVersion(raw) {
  if (raw == null) return null;
  const match = String(raw).trim().match(/^(\d+)/);
  if (!match) return null;
  return Number(match[1]);
}

function normalizeEngine(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

function isPostgresEngine(value) {
  const engine = normalizeEngine(value);
  return engine === 'postgres' || engine === 'postgresql';
}

function isAuroraPostgresEngine(value) {
  return normalizeEngine(value) === 'aurora-postgresql';
}

function engineLabel(finding) {
  return isAuroraPostgresEngine(finding.engine) ? 'Aurora PostgreSQL' : 'PostgreSQL';
}

function isServerlessClass(instanceClass) {
  return String(instanceClass).trim().toLowerCase() === 'db.serverless';
}

function classWarning(prefix, instanceClass, noun = 'instance class') {
  if (isServerlessClass(instanceClass)) {
    return `${prefix} is Aurora Serverless v2, billed per ACU-hour consumed; excluded from totals.`;
  }
  return `${prefix} has unknown or missing ${noun}${
    instanceClass ? ` "${instanceClass}"` : ''
  }; vCPU count unknown, excluded from totals.`;
}

function lookupVcpu(instanceClass) {
  if (instanceClass == null) return null;
  let key = String(instanceClass).trim().toLowerCase();
  if (!key) return null;
  if (!key.startsWith('db.')) key = `db.${key}`;
  return Object.prototype.hasOwnProperty.call(VCPU_TABLE, key) ? VCPU_TABLE[key] : null;
}

function normalizeRegionName(region) {
  return String(region == null ? '' : region).trim().toLowerCase();
}

function validateRegionValue(value, sourceLabel) {
  const region = normalizeRegionName(value);
  if (!Object.prototype.hasOwnProperty.call(PRICING, region)) {
    const where = sourceLabel ? ` (${sourceLabel})` : '';
    throw new UsageError(
      `Unsupported AWS region "${value}"${where}. Supported regions: ${SUPPORTED_REGIONS.join(', ')}.`
    );
  }
  return region;
}

function envRegion() {
  const raw = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
  if (!raw) return null;
  return normalizeRegionName(raw);
}

// An explicit --region must be valid. A detected region without built-in rates
// falls back to us-east-1 with a warning, so real repos still get an estimate.
function resolveRegion({ explicitRegion, detectedRegion, detectedSource, warnings }) {
  if (explicitRegion) return validateRegionValue(explicitRegion, '--region');
  const region = normalizeRegionName(detectedRegion) || envRegion();
  if (!region) {
    warnings.push('WARN: no region found, us-east-1 prices used, give --region');
    return 'us-east-1';
  }
  if (Object.prototype.hasOwnProperty.call(PRICING, region)) return region;
  const source = detectedRegion ? detectedSource : 'AWS_REGION/AWS_DEFAULT_REGION';
  warnings.push(
    `WARN: no built-in rates for AWS region "${region}" (${source}). Using us-east-1 rates as a baseline estimate; actual charges may differ.`
  );
  return 'us-east-1';
}

function regionFromAvailabilityZone(az) {
  if (typeof az !== 'string') return null;
  const trimmed = az.trim();
  if (!/^[a-z]{2}(?:-[a-z0-9]+)+-\d+[a-z]?$/i.test(trimmed)) return null;
  if (/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/i.test(trimmed)) return trimmed.toLowerCase();
  return trimmed.replace(/[a-z]$/i, '').toLowerCase();
}

function getPricing(region) {
  const regionName = validateRegionValue(region, 'pricing lookup');
  const entry = PRICING[regionName];
  return {
    region: regionName,
    label: entry.label,
    ratePerVcpuHourYear12: entry.ratePerVcpuHourYear12,
    ratePerVcpuHourYear3: entry.ratePerVcpuHourYear3,
  };
}

function billingLabel(finding) {
  if (finding.extendedSupportOff) return 'Extended Support switched off';
  if (finding.billingMode === 'aurora-instance') return 'Aurora instance (x1)';
  if (finding.billingMode === 'multi-az-cluster-member') return 'Multi-AZ DB cluster member (x1)';
  if (finding.billingMode === 'multi-az-cluster' || finding.billingMultiplier === 3) {
    return 'Multi-AZ cluster (x3)';
  }
  if (finding.role === 'read-replica') {
    return finding.multiAz ? 'Read replica, Multi-AZ (x2)' : 'Read replica (x1)';
  }
  return finding.multiAz ? 'Primary, Multi-AZ (x2)' : 'Primary, Single-AZ (x1)';
}

function createFinding(params) {
  const {
    source,
    id,
    file = null,
    line = null,
    engine = 'postgres',
    engineVersion,
    majorVersion,
    instanceClass = null,
    multiAz = false,
    role = 'primary',
    region,
    billingMultiplier,
    clusterMember = false,
    extendedSupportOff = false,
    notes = [],
    asOf = todayIso(),
  } = params;

  const rates = getPricing(region);
  const vcpus = lookupVcpu(instanceClass);
  const calendar = CALENDAR[majorVersion] ? { ...CALENDAR[majorVersion] } : null;
  let multiplier;
  if (clusterMember) multiplier = 1;
  else if (billingMultiplier != null) multiplier = billingMultiplier;
  else multiplier = multiAz ? 2 : 1;

  let billingMode;
  if (isAuroraPostgresEngine(engine)) billingMode = 'aurora-instance';
  else if (multiplier === 3) billingMode = 'multi-az-cluster';
  else if (clusterMember) billingMode = 'multi-az-cluster-member';
  else if (role === 'read-replica') billingMode = multiAz ? 'multi-az-read-replica' : 'single-az-read-replica';
  else billingMode = multiAz ? 'multi-az' : 'single-az';

  const priced = !extendedSupportOff && calendar != null && vcpus != null;
  const billableVcpus = priced ? vcpus * multiplier : null;
  const chargesStart = calendar ? calendar.extendedSupportStarts : null;
  const chargesEnd = calendar ? calendar.extendedSupportEnds : null;
  let ended = false;
  let monthsYear12 = null;
  let monthsYear3 = null;
  let cost = {
    hourlyYear12: null,
    monthlyYear12: null,
    annualYear12: null,
    hourlyYear3: null,
    monthlyYear3: null,
    annualYear3: null,
    remainingTotal: null,
  };
  if (priced) {
    const hourlyYear12 = billableVcpus * rates.ratePerVcpuHourYear12;
    const annualYear12 = round2(hourlyYear12 * HOURS_PER_YEAR);
    const hourlyYear3 = billableVcpus * rates.ratePerVcpuHourYear3;
    const annualYear3 = round2(hourlyYear3 * HOURS_PER_YEAR);
    const monthlyYear12 = round2(hourlyYear12 * HOURS_PER_MONTH);
    const monthlyYear3 = round2(hourlyYear3 * HOURS_PER_MONTH);
    if (asOf > chargesEnd) {
      ended = true;
      monthsYear12 = 0;
      monthsYear3 = 0;
      cost = {
        hourlyYear12: 0,
        monthlyYear12: 0,
        annualYear12: 0,
        hourlyYear3: 0,
        monthlyYear3: 0,
        annualYear3: 0,
        remainingTotal: 0,
      };
    } else {
      const from = asOf > chargesStart ? asOf : chargesStart;
      const m = countMonths(from, chargesEnd, calendar.year3Starts);
      monthsYear12 = round4(m.months12);
      monthsYear3 = round4(m.months3);
      cost = {
        hourlyYear12: round4(hourlyYear12),
        monthlyYear12,
        annualYear12,
        hourlyYear3: round4(hourlyYear3),
        monthlyYear3,
        annualYear3,
        remainingTotal: round2(m.months12 * monthlyYear12 + m.months3 * monthlyYear3),
      };
    }
  }

  const allNotes = notes.filter(Boolean);
  if (extendedSupportOff) allNotes.push(EXT_SUPPORT_OFF_NOTE);
  if (ended) allNotes.push(`Extended Support ended on ${chargesEnd}. AWS no longer offers it there; look at this instance today.`);
  if (isServerlessClass(instanceClass)) {
    const p = PRICING[rates.region];
    if (p.ratePerAcuHourYear12 == null || p.ratePerAcuHourYear3 == null) {
      allNotes.push(
        `Aurora Serverless v2 Extended Support is billed per ACU-hour consumed; no ACU rate is published for ${rates.region}. Not included in totals because it depends on usage.`
      );
    } else {
      allNotes.push(
        `Aurora Serverless v2 Extended Support is billed per ACU-hour consumed: ${fmtRate(p.ratePerAcuHourYear12)} Years 1-2, ${fmtRate(p.ratePerAcuHourYear3)} Year 3 in ${rates.region}. Not included in totals because it depends on usage.`
      );
    }
  }

  return {
    source,
    id,
    file,
    line,
    engine: normalizeEngine(engine) || 'postgres',
    engineVersion: String(engineVersion),
    majorVersion,
    instanceClass: instanceClass ? String(instanceClass) : null,
    vcpus,
    role,
    multiAz: Boolean(multiAz),
    billingMode,
    billingMultiplier: multiplier,
    billableVcpus: ended ? 0 : billableVcpus,
    region: rates.region,
    ratePerVcpuHourYear12: rates.ratePerVcpuHourYear12,
    ratePerVcpuHourYear3: rates.ratePerVcpuHourYear3,
    hourlyYear12: cost.hourlyYear12,
    monthlyYear12: cost.monthlyYear12,
    annualYear12: cost.annualYear12,
    hourlyYear3: cost.hourlyYear3,
    monthlyYear3: cost.monthlyYear3,
    annualYear3: cost.annualYear3,
    chargesStart,
    chargesEnd,
    monthsYear12,
    monthsYear3,
    remainingTotal: cost.remainingTotal,
    extendedSupportOff,
    ended,
    calendar,
    notes: allNotes,
  };
}

// Aurora bills every cluster instance separately, so one finding per instance.
// members: [{ name, instanceClass, copies, notes }]
function auroraClusterFindings({ id, members, warnings, where, base }) {
  const list = members.length
    ? members
    : [{ name: null, instanceClass: null, copies: 1, notes: ['No cluster instances found for this Aurora cluster.'] }];
  const findings = [];
  for (const member of list) {
    const memberId = member.name ? `${id}/${member.name}` : id;
    if (lookupVcpu(member.instanceClass) == null) {
      warnings.push(classWarning(`${where} (${memberId})`, member.instanceClass));
    }
    const copies = member.copies == null ? 1 : member.copies;
    for (let copy = 0; copy < copies; copy += 1) {
      findings.push(
        createFinding({
          ...base,
          engine: 'aurora-postgresql',
          id: copies > 1 ? `${memberId}-${copy + 1}` : memberId,
          instanceClass: member.instanceClass,
          role: 'cluster-instance',
          notes: member.notes || [],
        })
      );
    }
  }
  return findings;
}

function summarize(findings, stats, asOf) {
  const priced = findings.filter((f) => !f.extendedSupportOff && f.calendar && f.billableVcpus != null);
  const unpriced = findings.filter((f) => !f.extendedSupportOff && !(f.calendar && f.billableVcpus != null));
  const off = findings.filter((f) => f.extendedSupportOff);
  const hasPriced = priced.length > 0;
  const sum = (field) => round2(priced.reduce((acc, f) => acc + (typeof f[field] === 'number' ? f[field] : 0), 0));
  const sumHourly = (field) => round4(priced.reduce((acc, f) => acc + (typeof f[field] === 'number' ? f[field] : 0), 0));
  const billableVcpus = priced.reduce((acc, f) => acc + (f.ended ? 0 : f.billableVcpus || 0), 0);
  const exposed = findings.length;
  const supported = stats && typeof stats.supportedInstances === 'number' ? stats.supportedInstances : 0;
  const incurring = findings.filter(
    (f) => !f.extendedSupportOff && (priced.includes(f) ? !f.ended && f.remainingTotal > 0 : f.calendar != null && asOf <= f.chargesEnd)
  ).length;
  return {
    asOf,
    exposureFound: exposed > 0,
    exposedInstances: exposed,
    pricedInstances: priced.length,
    unpricedInstances: unpriced.length,
    extendedSupportOff: off.length,
    incurringInstances: incurring,
    endedInstances: priced.filter((f) => f.ended).length,
    scannedInstances: exposed + supported,
    supportedInstances: supported,
    unknownVcpuInstances: findings.filter((f) => f.vcpus == null).length,
    billableVcpus,
    hourlyYear12: hasPriced ? sumHourly('hourlyYear12') : null,
    monthlyYear12: hasPriced ? sum('monthlyYear12') : null,
    annualYear12: hasPriced ? sum('annualYear12') : null,
    hourlyYear3: hasPriced ? sumHourly('hourlyYear3') : null,
    monthlyYear3: hasPriced ? sum('monthlyYear3') : null,
    annualYear3: hasPriced ? sum('annualYear3') : null,
    remainingTotal: hasPriced ? sum('remainingTotal') : null,
  };
}

function buildResult({ mode, source, findings, warnings, stats, asOf = todayIso() }) {
  const summary = summarize(findings, stats, asOf);
  const usedRegions = [];
  for (const finding of findings) {
    if (!usedRegions.includes(finding.region)) usedRegions.push(finding.region);
  }
  let regions = usedRegions;
  if (regions.length === 0) {
    if (stats && Array.isArray(stats.regions) && stats.regions.length > 0) regions = stats.regions.slice();
    else {
      const fallback = (stats && stats.defaultRegion) || 'us-east-1';
      regions = [fallback];
    }
  }
  const singleRegion = regions.length === 1 && PRICING[regions[0]] ? PRICING[regions[0]] : null;
  const rates = {};
  for (const r of SUPPORTED_REGIONS) {
    rates[r] = {
      region: r,
      name: PRICING[r].label,
      ratePerVcpuHourYear12: PRICING[r].ratePerVcpuHourYear12,
      ratePerVcpuHourYear3: PRICING[r].ratePerVcpuHourYear3,
      ratePerAcuHourYear12: PRICING[r].ratePerAcuHourYear12,
      ratePerAcuHourYear3: PRICING[r].ratePerAcuHourYear3,
    };
  }

  return {
    tool: TOOL,
    version: VERSION,
    generatedAt: new Date().toISOString(),
    asOf,
    mode,
    source,
    region: regions.length === 1 ? regions[0] : 'mixed',
    regions,
    currency: 'USD',
    pricing: {
      currency: 'USD',
      region: singleRegion ? regions[0] : null,
      ratePerVcpuHourYear12: singleRegion ? singleRegion.ratePerVcpuHourYear12 : null,
      ratePerVcpuHourYear3: singleRegion ? singleRegion.ratePerVcpuHourYear3 : null,
      hoursPerMonth: HOURS_PER_MONTH,
      hoursPerYear: HOURS_PER_YEAR,
      year1And2Months: 24,
      year3Months: 12,
      rates,
    },
    summary,
    instances: findings,
    warnings: [...new Set(warnings)],
  };
}

// ---------------------------------------------------------------------------
// AWS CLI JSON mode
// ---------------------------------------------------------------------------

function auditRdsJson(text, { label, explicitRegion, asOf = todayIso() }) {
  if (!text || !String(text).trim()) {
    throw new UsageError(`No JSON content received from ${label}.`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new UsageError(`Invalid JSON from ${label}: ${err.message}`);
  }

  let rows;
  if (Array.isArray(parsed)) {
    rows = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.DBInstances)) {
    rows = parsed.DBInstances;
  } else {
    throw new UsageError(
      `Expected AWS RDS JSON with a DBInstances array from ${label}. Run: aws rds describe-db-instances --output json`
    );
  }

  const warnings = [];
  const findings = [];
  let scannedPostgres = 0;
  let supported = 0;

  const replicaIds = new Set();
  for (const row of rows) {
    if (row && typeof row === 'object' && Array.isArray(row.ReadReplicaDBInstanceIdentifiers)) {
      for (const rid of row.ReadReplicaDBInstanceIdentifiers) {
        if (rid != null) replicaIds.add(String(rid));
      }
    }
  }

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      warnings.push(`Skipped DBInstances record ${idx + 1}: not an object.`);
      continue;
    }
    const id = row.DBInstanceIdentifier != null ? String(row.DBInstanceIdentifier) : `db-instance-${idx + 1}`;
    const engine = normalizeEngine(row.Engine);
    const isAurora = isAuroraPostgresEngine(engine);
    if (!isPostgresEngine(engine) && !isAurora) continue;

    const engineVersion = row.EngineVersion != null ? String(row.EngineVersion) : '';
    const major = parseMajorVersion(engineVersion);
    if (major == null) {
      warnings.push(`Instance ${id}: missing or unparseable EngineVersion; skipped.`);
      continue;
    }
    scannedPostgres += 1;
    if (major >= 15) {
      supported += 1;
      continue;
    }

    const instanceClass = row.DBInstanceClass != null ? String(row.DBInstanceClass) : null;
    if (lookupVcpu(instanceClass) == null) {
      warnings.push(classWarning(`Instance ${id}`, instanceClass));
    }

    const isReplica =
      row.ReadReplicaSourceDBInstanceIdentifier != null &&
      String(row.ReadReplicaSourceDBInstanceIdentifier).trim() !== '';
    const isListedReplica =
      row.DBInstanceIdentifier != null && replicaIds.has(String(row.DBInstanceIdentifier));
    const clusterMember =
      !isAurora && isPostgresEngine(engine) && row.DBClusterIdentifier != null && String(row.DBClusterIdentifier).trim() !== '';
    const role = isAurora
      ? 'cluster-instance'
      : clusterMember
        ? 'multi-az-cluster-member'
        : isReplica || isListedReplica
          ? 'read-replica'
          : 'primary';
    const multiAz = !isAurora && !clusterMember && (row.MultiAZ === true || String(row.MultiAZ).toLowerCase() === 'true');
    const extendedSupportOff = String(row.EngineLifecycleSupport || '').trim() === EXT_SUPPORT_OFF;

    const detectedRegion = regionFromAvailabilityZone(row.AvailabilityZone);
    const region = resolveRegion({
      explicitRegion,
      detectedRegion,
      detectedSource: `AvailabilityZone "${row.AvailabilityZone}" on ${id}`,
      warnings,
    });

    const notes = [];
    if (String(row.DBInstanceStatus || '').toLowerCase() === 'stopped') {
      notes.push('DB instance status is stopped; costs assume it runs for the full exposure period.');
    }
    if (row.PendingModifiedValues && typeof row.PendingModifiedValues === 'object' && row.PendingModifiedValues.EngineVersion != null) {
      const pendingVersion = String(row.PendingModifiedValues.EngineVersion).trim();
      if (pendingVersion) {
        const pendingMajor = parseMajorVersion(pendingVersion);
        let note = `Pending change to EngineVersion ${pendingVersion} in PendingModifiedValues.`;
        if (pendingMajor != null && pendingMajor >= 15) note += ' The charge ends once this upgrade is applied.';
        notes.push(note);
      }
    }
    if (major < 11) {
      warnings.push(
        `Instance ${id}: PostgreSQL ${major} is older than the tracked PG 11-14 calendar; listed here and left out of the sums.`
      );
    }

    findings.push(
      createFinding({
        source: 'rds-json',
        id,
        file: label,
        line: null,
        engine: isAurora ? 'aurora-postgresql' : 'postgres',
        engineVersion,
        majorVersion: major,
        instanceClass,
        multiAz,
        role,
        region,
        clusterMember,
        extendedSupportOff,
        notes,
        asOf,
      })
    );
  }

  const stats = {
    supportedInstances: supported,
    defaultRegion: explicitRegion || undefined,
  };
  if (!stats.defaultRegion) {
    const env = envRegion();
    stats.defaultRegion = env && PRICING[env] ? env : 'us-east-1';
  }

  return buildResult({
    mode: 'rds-json',
    source: { mode: 'rds-json', target: label, input: 'aws rds describe-db-instances JSON' },
    findings,
    warnings,
    stats: { ...stats, scannedInstances: scannedPostgres },
    asOf,
  });
}

// ---------------------------------------------------------------------------
// Comment stripping and balanced delimiters for IaC source files
// ---------------------------------------------------------------------------

function stripComments(text, lang) {
  if (lang === 'yaml') return stripYamlComments(text);
  const allowHash = lang === 'hcl' || lang === 'python';
  const allowSlash = lang === 'hcl' || lang === 'ts';
  const allowBlock = lang === 'hcl' || lang === 'ts';
  const tripleQuotes = lang === 'python';
  const quoteChars = lang === 'hcl' ? new Set(['"']) : new Set(['"', "'", '`']);

  const out = [];
  let i = 0;
  const n = text.length;

  const blank = (count) => {
    for (let k = 0; k < count && i + k < n; k++) {
      out.push(text[i + k] === '\n' ? '\n' : ' ');
    }
  };

  while (i < n) {
    const ch = text[i];

    if (tripleQuotes && (text.startsWith('"""', i) || text.startsWith("'''", i))) {
      const q = text.slice(i, i + 3);
      blank(3);
      i += 3;
      while (i < n && !text.startsWith(q, i)) {
        if (text[i] === '\\' && i + 1 < n) {
          out.push(' ');
          out.push(text[i + 1] === '\n' ? '\n' : ' ');
          i += 2;
          continue;
        }
        out.push(text[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      if (i < n) {
        blank(3);
        i += 3;
      }
      continue;
    }

    if (quoteChars.has(ch) || (lang === 'ts' && ch === '`')) {
      const quote = ch;
      out.push(ch);
      i += 1;
      while (i < n) {
        const c = text[i];
        out.push(c);
        i += 1;
        if (c === '\\' && i < n) {
          out.push(text[i]);
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }

    if (allowBlock && ch === '/' && text[i + 1] === '*') {
      blank(2);
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        out.push(text[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      if (i < n) {
        blank(2);
        i += 2;
      }
      continue;
    }

    if (allowSlash && ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    if (allowHash && ch === '#') {
      while (i < n && text[i] !== '\n') {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

function stripYamlComments(text) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inSingle) {
          if (c === "'") {
            if (line[i + 1] === "'") i += 1;
            else inSingle = false;
          }
          continue;
        }
        if (inDouble) {
          if (c === '\\') i += 1;
          else if (c === '"') inDouble = false;
          continue;
        }
        if (c === "'" || c === '"') {
          const prev = i === 0 ? '' : line[i - 1];
          const before = line.slice(0, i).trimEnd();
          if (i === 0 || /\s/.test(prev) && (before.endsWith(':') || before.endsWith('-') || before === '')) {
            if (c === "'") inSingle = true;
            else inDouble = true;
          }
          continue;
        }
        if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

function findMatching(text, openIndex) {
  const open = text[openIndex];
  let close;
  if (open === '{') close = '}';
  else if (open === '(') close = ')';
  else if (open === '[') close = ']';
  else return -1;

  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function lineAt(text, index) {
  let line = 1;
  const limit = Math.min(index, text.length);
  for (let i = 0; i < limit; i++) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// Terraform (.tf) scanning
// ---------------------------------------------------------------------------

function parseHclAttrs(body) {
  const attrs = {};
  let i = 0;
  const n = body.length;

  while (i < n) {
    while (i < n && /\s/.test(body[i])) i += 1;
    if (i >= n) break;
    if (!/[A-Za-z_]/.test(body[i])) {
      i += 1;
      continue;
    }
    const keyStart = i;
    while (i < n && /[A-Za-z0-9_-]/.test(body[i])) i += 1;
    const key = body.slice(keyStart, i);
    while (i < n && (body[i] === ' ' || body[i] === '\t')) i += 1;

    if (body[i] === '=' && body[i + 1] !== '=') {
      i += 1;
      while (i < n && (body[i] === ' ' || body[i] === '\t')) i += 1;
      const valueStart = i;
      let depth = 0;
      while (i < n) {
        const c = body[i];
        if (c === '"' || c === "'") {
          const quote = c;
          i += 1;
          while (i < n) {
            if (body[i] === '\\') {
              i += 2;
              continue;
            }
            if (body[i] === quote) {
              i += 1;
              break;
            }
            i += 1;
          }
          continue;
        }
        if (c === '{' || c === '[' || c === '(') {
          depth += 1;
          i += 1;
          continue;
        }
        if (c === '}' || c === ']' || c === ')') {
          if (depth === 0) break;
          depth -= 1;
          i += 1;
          continue;
        }
        if (c === '\n' && depth === 0) break;
        i += 1;
      }
      const raw = body.slice(valueStart, i).trim();
      if (raw !== '') attrs[key] = raw;
      continue;
    }

    while (i < n && body[i] !== '{' && body[i] !== '\n') i += 1;
    if (body[i] === '{') {
      const close = findMatching(body, i);
      if (close === -1) break;
      i = close + 1;
    } else if (body[i] === '\n') {
      i += 1;
    }
  }

  return attrs;
}

function unquoteHclString(raw) {
  const inner = raw.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (next === 'n') {
        out += '\n';
        i += 1;
        continue;
      }
      if (next === 'r') {
        out += '\r';
        i += 1;
        continue;
      }
      if (next === 't') {
        out += '\t';
        i += 1;
        continue;
      }
      if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(inner.slice(i + 2, i + 6))) {
        out += String.fromCharCode(parseInt(inner.slice(i + 2, i + 6), 16));
        i += 5;
        continue;
      }
      out += next;
      i += 1;
      continue;
    }
    out += c;
  }
  return out;
}

function resolveHclRef(kind, name, ctx, seen) {
  const key = `${kind}.${name}`;
  if (seen.has(key)) return { resolved: false };
  const table = kind === 'var' ? ctx.vars : ctx.locals;
  if (!table || !Object.prototype.hasOwnProperty.call(table, name)) return { resolved: false };
  const nextSeen = new Set(seen);
  nextSeen.add(key);
  return resolveHcl(table[name], ctx, nextSeen);
}

function resolveHcl(raw, ctx, seen = new Set()) {
  if (raw == null) return { resolved: false };
  const value = String(raw).trim();
  if (!value) return { resolved: false };

  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    const unquoted = unquoteHclString(value);
    const interp = unquoted.match(/^\$\{\s*(var|local)\.([A-Za-z0-9_]+)\s*\}$/);
    if (interp) return resolveHclRef(interp[1], interp[2], ctx, seen);
    return { resolved: true, value: unquoted };
  }

  const ref = value.match(/^(var|local)\.([A-Za-z0-9_]+)$/);
  if (ref) return resolveHclRef(ref[1], ref[2], ctx, seen);

  if (value === 'true') return { resolved: true, value: true };
  if (value === 'false') return { resolved: true, value: false };
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return { resolved: true, value: Number(value) };
  const data = value.match(/^data\.aws_rds_engine_version\.([A-Za-z0-9_-]+)\.(engine|version|version_actual)$/);
  if (data) {
    const attrs = ctx.data && ctx.data[data[1]];
    const key = `data.${data[1]}.${data[2]}`;
    if (!attrs || seen.has(key)) return { resolved: false };
    return resolveHcl(attrs[data[2] === 'engine' ? 'engine' : 'version'], ctx, new Set(seen).add(key));
  }
  if (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value)) return { resolved: true, value };

  return { resolved: false };
}

function eachHclBlock(text, re, fn) {
  let match;
  while ((match = re.exec(text))) {
    const open = match.index + match[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) continue;
    re.lastIndex = close + 1;
    fn(match, parseHclAttrs(text.slice(open + 1, close)));
  }
}

// Terraform scope is the directory: variables.tf, providers.tf and cluster
// instances usually live next to, not inside, the file that declares the DB.
function buildTerraformContext(rawTexts) {
  const ctx = { vars: {}, locals: {}, data: {}, providers: [], clusterInstances: [], postgresEngine: null };
  const texts = rawTexts.map((raw) => stripComments(raw, 'hcl'));
  for (const text of texts) {
    eachHclBlock(text, /\bvariable\s+"?([A-Za-z0-9_-]+)"?\s*\{/g, (m, attrs) => {
      if (attrs.default != null) ctx.vars[m[1]] = attrs.default;
    });
    eachHclBlock(text, /\blocals\s*\{/g, (m, attrs) => Object.assign(ctx.locals, attrs));
    eachHclBlock(text, /\bdata\s+"aws_rds_engine_version"\s+"([A-Za-z0-9_-]+)"\s*\{/g, (m, attrs) => {
      ctx.data[m[1]] = attrs;
    });
    eachHclBlock(text, /\bresource\s+"aws_rds_cluster_instance"\s+"([A-Za-z0-9_-]+)"\s*\{/g, (m, attrs) => {
      ctx.clusterInstances.push({ name: m[1], attrs });
    });
  }
  for (const text of texts) {
    eachHclBlock(text, /\b(?:resource\s+"aws_(?:db_instance|rds_cluster)"|module)\s+"[^"]+"\s*\{/g, (m, attrs) => {
      const engine = hclString(attrs.engine, ctx);
      if (isPostgresEngine(engine) || isAuroraPostgresEngine(engine)) ctx.postgresEngine = engine;
    });
    eachHclBlock(text, /\bprovider\s+"aws"\s*\{/g, (m, attrs) => {
      ctx.providers.push({ alias: hclString(attrs.alias, ctx), region: hclString(attrs.region, ctx) });
    });
  }
  return ctx;
}

// Resolved literal as a string, or null for references we cannot follow.
function hclString(raw, ctx) {
  const res = resolveHcl(raw, ctx);
  if (!res.resolved || res.value == null) return null;
  const value = String(res.value).trim();
  if (!value || value === 'null' || value.includes('${')) return null;
  if (/^(?:var|local|module|data|each|count|self|aws_[a-z_]+)\./.test(value)) return null;
  return value;
}

function hclCopies(attrs, ctx) {
  if (attrs.count == null) {
    return { copies: 1, notes: attrs.for_each != null ? ['Uses for_each; estimated as a single copy.'] : [], warning: null };
  }
  const n = Number(hclString(attrs.count, ctx) ?? NaN);
  if (Number.isInteger(n) && n >= 0) {
    if (n > 1000) return { copies: 1000, notes: [], warning: `count ${n} is above 1000; capped at 1000.` };
    return { copies: n, notes: [], warning: null };
  }
  return { copies: 1, notes: ['count could not be resolved; estimated as a single copy.'], warning: null };
}

// Entries of a literal HCL map of objects: { one = { ... }, 2 = { ... } }.
// Returns null when the value is not a literal map (for expression, merge(), reference).
function hclMapEntries(raw, ctx) {
  let value = String(raw == null ? '' : raw).trim();
  const ref = value.match(/^(var|local)\.([A-Za-z0-9_-]+)$/);
  if (ref) value = String((ref[1] === 'var' ? ctx.vars : ctx.locals)[ref[2]] ?? '').trim();
  if (!value.startsWith('{') || /^\{\s*for\b/.test(value)) return null;
  const entries = [];
  eachHclBlock(value.slice(1, -1), /(?:"([^"]+)"|([A-Za-z0-9_-]+))\s*[=:]\s*\{/g, (m, attrs) => {
    entries.push({ name: m[1] || m[2], attrs });
  });
  return entries;
}

const MODULE_FAMILY_KEYS = [
  'family',
  'cluster_family',
  'db_parameter_group',
  'db_parameter_group_family',
  'db_cluster_parameter_group_family',
];

// Engine and version for a module or resource block.
// Returns null for anything that is not PostgreSQL, { unresolved } when it may be.
function detectTerraformPostgres(attrs, ctx, source, childEngine) {
  if (source != null && /(?:parameter|option|subnet|security)[-_]?group|proxy/i.test(source)) return null;
  // A local module called without a version is reported from its own files.
  if (source != null && /^\.\.?\//.test(source) && attrs.engine_version == null) return null;

  let version = hclString(attrs.engine_version, ctx);
  let family = null;
  if (source != null) {
    for (const key of MODULE_FAMILY_KEYS) {
      const m = (hclString(attrs[key], ctx) || '').match(/^(aurora-)?postgres(?:ql)?(\d+)/i);
      if (m && !family) family = { aurora: Boolean(m[1]), major: m[2] };
    }
    if (parseMajorVersion(version) == null) {
      version = hclString(attrs.major_engine_version, ctx) || (family && family.major);
    }
  }

  const engineRaw = hclString(attrs.engine, ctx) || (attrs.engine == null ? childEngine : null);
  let aurora;
  let inferred = false;
  if (engineRaw != null) {
    aurora = isAuroraPostgresEngine(engineRaw);
    if (!aurora && !isPostgresEngine(engineRaw)) return null;
  } else {
    const hint =
      source == null || (/(?:^|[^a-z])(?:rds|aurora|postgres(?:ql)?|pg)(?:[^a-z]|$)/i.test(source) &&
        !/mysql|mariadb|oracle|sqlserver|mssql/i.test(source));
    // Without an engine, 12.x to 19.x is a PostgreSQL version shape. 11.x is also MariaDB,
    // and 14.00 style versions are SQL Server.
    const shape = /^1[2-9](?:\.[1-9]\d?)?$/.test(version || '');
    if (!family && !(hint && shape)) {
      const maybe = hint && attrs.engine != null && parseMajorVersion(version) == null;
      return maybe ? { unresolved: 'may use PostgreSQL but its engine' } : null;
    }
    inferred = true;
    aurora = family ? family.aurora : /aurora/i.test(source || '');
  }
  if (parseMajorVersion(version) == null) {
    const named = source == null || /rds|aurora|postgres/i.test(source) || attrs.engine_version != null;
    return named ? { unresolved: 'uses postgres but engine_version' } : null;
  }
  // Non-RDS modules can carry their own engine_version (for example DMS 3.x).
  if (source != null && parseMajorVersion(version) < 9) return null;
  return { version, aurora, inferred };
}

function scanTerraformFile(relPath, rawText, { explicitRegion, context, overriddenDirs = new Set(), tfDirs = new Map(), asOf = todayIso() }) {
  const text = stripComments(rawText, 'hcl');
  const findings = [];
  const warnings = [];
  const localModuleDirs = [];
  let supported = 0;
  const ctx = context || buildTerraformContext([rawText]);
  const providers = ctx.providers;
  const dir = path.posix.dirname(relPath);
  let match;

  const resRe = /\b(?:resource\s+"?(aws_db_instance|aws_rds_cluster)"?|module)\s+"?([A-Za-z0-9_-]+)"?\s*\{/g;
  while ((match = resRe.exec(text))) {
    const open = match.index + match[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) continue;
    const type = match[1] || 'module';
    const isModule = type === 'module';
    const name = match[2];
    const attrs = parseHclAttrs(text.slice(open + 1, close));
    const line = lineAt(text, match.index);
    resRe.lastIndex = close + 1;

    const { copies, notes: copyNotes, warning: copyWarning } = hclCopies(attrs, ctx);
    if (copies === 0) continue;

    const source = isModule ? hclString(attrs.source, ctx) || '' : null;
    if (isModule && ['create', 'create_db_instance', 'create_cluster'].some((k) => hclString(attrs[k], ctx) === 'false')) {
      continue;
    }

    const childDir = isModule && /^\.\.?\//.test(source) ? path.posix.join(dir, source).replace(/\/$/, '') : null;
    const child = tfDirs.get(childDir);
    const detected = detectTerraformPostgres(attrs, ctx, source, child ? child.postgresEngine : null);
    if (!detected) continue;
    // The module call already sets this version; do not also count the module's own default.
    if (!isModule && overriddenDirs.has(dir) && /\bvar\./.test(attrs.engine_version || '')) continue;
    if (detected.unresolved) {
      warnings.push(`${relPath}:${line}: ${type}.${name} ${detected.unresolved} could not be resolved; skipped.`);
      continue;
    }
    if (copyWarning) warnings.push(`${relPath}:${line}: ${type}.${name} ${copyWarning}`);
    const engineVersion = detected.version;
    const major = parseMajorVersion(engineVersion);
    if (childDir) localModuleDirs.push(childDir);
    if (major >= 15) {
      supported += copies;
      continue;
    }
    if (major < 11) {
      warnings.push(`${relPath}:${line}: ${type}.${name} uses PostgreSQL ${major}, older than the tracked PG 11-14 calendar; listed here and left out of the sums.`);
    }

    const isCluster =
      type === 'aws_rds_cluster' ||
      (isModule && !detected.aurora && (attrs.db_cluster_instance_class != null || attrs.cluster_instance_class != null));
    let id = `${type}.${name}`;
    const idRaw = isModule
      ? attrs.identifier
      : isCluster && attrs.cluster_identifier != null
        ? attrs.cluster_identifier
        : attrs.identifier;
    const idRes = resolveHcl(idRaw, ctx);
    if (idRes.resolved && idRes.value != null && String(idRes.value).trim() !== '') {
      id = String(idRes.value).trim();
    }

    const classOf = (...keys) => hclString(attrs[keys.find((k) => attrs[k] != null)], ctx);
    const instanceClass = isCluster
      ? classOf('db_cluster_instance_class', 'cluster_instance_class', 'instance_class')
      : classOf('instance_class', 'cluster_instance_class', 'instance_type');
    if (!detected.aurora && lookupVcpu(instanceClass) == null) {
      warnings.push(classWarning(`${relPath}:${line}: ${type}.${name} (${id})`, instanceClass));
    }

    const multiRes = resolveHcl(attrs.multi_az, ctx);
    let multiAz = false;
    if (multiRes.resolved) {
      multiAz = multiRes.value === true || String(multiRes.value).toLowerCase() === 'true';
    } else if (!isCluster && attrs.multi_az != null) {
      warnings.push(`${relPath}:${line}: ${type}.${name} (${id}) multi_az could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on.`);
    }
    if (isCluster) multiAz = true;
    const extendedSupportOff = hclString(attrs.engine_lifecycle_support, ctx) === EXT_SUPPORT_OFF;

    let role = 'primary';
    if (!isCluster && attrs.replicate_source_db != null) role = 'read-replica';

    let providerRegion = null;
    const moduleProvider = isModule && String(attrs.providers || '').match(/\baws\s*=\s*(aws(?:\.[A-Za-z0-9_-]+)?)/);
    const providerRaw = moduleProvider ? moduleProvider[1] : attrs.provider;
    if (providerRaw != null) {
      const pRes = resolveHcl(providerRaw, ctx);
      const pStr = pRes.resolved ? String(pRes.value) : '';
      if (pStr.startsWith('aws.')) {
        const alias = pStr.slice(4);
        const found = providers.find((p) => p.alias === alias);
        if (found) providerRegion = found.region;
      } else if (pStr === 'aws') {
        const found = providers.find((p) => p.alias == null);
        if (found) providerRegion = found.region;
      }
    } else {
      const found = providers.find((p) => p.alias == null);
      if (found) providerRegion = found.region;
    }

    const region = resolveRegion({
      explicitRegion,
      detectedRegion: providerRegion,
      detectedSource: `AWS provider region in ${relPath}`,
      warnings,
    });

    const notes = [...copyNotes];
    if (detected.inferred) {
      notes.push('Engine is not a literal in this block; PostgreSQL inferred from the version or parameter group family.');
    }
    if (detected.aurora) {
      let members;
      if (isModule) {
        // terraform-aws-modules/rds-aurora uses an instances map, cloudposse/rds-cluster uses cluster_size.
        const entries = hclMapEntries(attrs.instances, ctx);
        if (entries && entries.length) {
          members = entries.map((e) => ({
            name: e.name,
            instanceClass: hclString(e.attrs.instance_class, ctx) || instanceClass,
            notes,
          }));
        } else {
          const size = Number(hclString(attrs.cluster_size, ctx) ?? NaN);
          const known = Number.isInteger(size) && size > 0;
          if (known && size > 1000) {
            warnings.push(`${relPath}:${line}: module.${name} cluster_size ${size} is above 1000; capped at 1000.`);
          }
          members = [
            {
              name: null,
              instanceClass,
              copies: known ? Math.min(size, 1000) : 1,
              notes: known ? notes : [...notes, 'Instance count could not be resolved; estimated as a single instance.'],
            },
          ];
        }
      } else {
        const refRe = new RegExp(`\\baws_rds_cluster\\.${escapeRegExp(name)}(?![\\w-])`);
        const literalId = hclString(attrs.cluster_identifier, ctx);
        members = ctx.clusterInstances
          .filter(({ attrs: a }) => {
            const raw = a.cluster_identifier || '';
            return refRe.test(raw) || (literalId != null && hclString(raw, ctx) === literalId);
          })
          .map(({ name: memberName, attrs: a }) => {
            const c = hclCopies(a, ctx);
            if (c.warning) warnings.push(`${relPath}:${line}: aws_rds_cluster_instance.${memberName} ${c.warning}`);
            return {
              name: memberName,
              instanceClass: hclString(a.instance_class, ctx),
              copies: c.copies,
              notes: [...notes, ...c.notes],
            };
          });
        // Every instance has count = 0: the cluster has no compute to bill.
        if (members.length && members.every((m) => m.copies === 0)) continue;
      }
      for (let copy = 0; copy < copies; copy += 1) {
        findings.push(
          ...auroraClusterFindings({
            id: copies > 1 ? `${id}-${copy + 1}` : id,
            members,
            warnings,
            where: `${relPath}:${line}: ${type}.${name}`,
            base: {
              source: 'terraform',
              file: relPath,
              line,
              engineVersion,
              majorVersion: major,
              region,
              extendedSupportOff,
              asOf,
            },
          })
        );
      }
      continue;
    }
    if (isCluster) {
      notes.push('Terraform aws_rds_cluster with engine postgres is an RDS Multi-AZ DB cluster; billed as 3 DB instances.');
    }

    for (let copy = 0; copy < copies; copy += 1) {
      const copyId = copies > 1 ? `${id}-${copy + 1}` : id;
      findings.push(
        createFinding({
          source: 'terraform',
          id: copyId,
          file: relPath,
          line,
          engine: 'postgres',
          engineVersion,
          majorVersion: major,
          instanceClass,
          multiAz,
          role,
          region,
          billingMultiplier: isCluster ? 3 : undefined,
          extendedSupportOff,
          notes: notes.slice(),
          asOf,
        })
      );
    }
  }

  return {
    findings,
    warnings,
    scannedPostgres: findings.length + supported,
    supported,
    localModuleDirs,
  };
}

// ---------------------------------------------------------------------------
// AWS CDK (.ts / .py) scanning
// ---------------------------------------------------------------------------

function cdkSizeToSize(token) {
  const t = String(token || '').trim().toUpperCase();
  if (t === 'MICRO') return 'micro';
  if (t === 'SMALL') return 'small';
  if (t === 'MEDIUM') return 'medium';
  if (t === 'LARGE') return 'large';
  if (t === 'XLARGE') return 'xlarge';
  const m = t.match(/^XLARGE(\d+)$/);
  if (m) return `${m[1]}xlarge`;
  return t.toLowerCase();
}

function normalizeInstanceClassString(value) {
  let v = String(value == null ? '' : value).trim().toLowerCase();
  if (!v) return null;
  if (!v.startsWith('db.')) v = `db.${v}`;
  return v;
}

function detectCdkRegionHint(src) {
  const re = /\bregion\s*[:=]\s*['"]([a-z]{2}(?:-[a-z0-9]+)+-\d+)['"]/g;
  let m;
  let found = null;
  while ((m = re.exec(src))) {
    if (!found) found = m[1];
  }
  return found;
}

function cdkInstanceClass(body) {
  let instanceClass = null;
  const ofm = body.match(
    /InstanceType\.of\(\s*[^,()]*?InstanceClass\.([A-Za-z0-9_]+)\s*,\s*[^,()]*?InstanceSize\.([A-Za-z0-9_]+)\s*\)/
  );
  if (ofm) {
    instanceClass = `db.${ofm[1].toLowerCase()}.${cdkSizeToSize(ofm[2])}`;
  } else {
    let cstr = body.match(/(?:new\s+)?(?:ec2\.)?InstanceType\(\s*['"]([^'"]+)['"]\s*\)/);
    if (!cstr) cstr = body.match(/\binstance_?[Tt]ype\s*[:=]\s*['"]([^'"]+)['"]/);
    if (cstr) instanceClass = normalizeInstanceClassString(cstr[1]);
  }
  return instanceClass;
}

// Aurora cluster instances: writer/readers (ClusterInstance.*) or the deprecated
// instances + instanceProps pair. CDK defaults: 2 instances, db.t3.medium.
function cdkLifecycleOff(body) {
  return (
    /\b(?:engineLifecycleSupport|engine_lifecycle_support)\s*[:=]\s*['"]open-source-rds-extended-support-disabled['"]/.test(body) ||
    /\b(?:engineLifecycleSupport|engine_lifecycle_support)\s*[:=]\s*(?:[A-Za-z_$][\w$]*\.)*EngineLifecycleSupport\.OPEN_SOURCE_RDS_EXTENDED_SUPPORT_DISABLED\b/.test(body)
  );
}

function cdkClusterMembers(body, constructType, warnings, where) {
  if (constructType === 'ServerlessCluster') {
    return [{ name: null, instanceClass: null, notes: ['Aurora Serverless v1 cluster; capacity is not a fixed vCPU count.'] }];
  }
  const classOf = (text) => cdkInstanceClass(text) || (/instance_?type\b/i.test(text) ? null : 'db.t3.medium');
  const members = [];
  const re = /\bClusterInstance\.(provisioned|serverless_?v2)\s*\(/gi;
  let m;
  while ((m = re.exec(body))) {
    const open = m.index + m[0].length - 1;
    const close = findMatching(body, open);
    if (close === -1) continue;
    const args = body.slice(open + 1, close);
    const name = args.match(/^\s*['"]([^'"]+)['"]/);
    members.push({
      name: name ? name[1] : `instance-${members.length + 1}`,
      instanceClass: /^serverless/i.test(m[1]) ? 'db.serverless' : classOf(args),
    });
  }
  if (members.length) return members;
  if (/\bwriter\s*[:=,]/.test(body)) {
    return [{ name: null, instanceClass: null, notes: ['Cluster instances are not literals in this construct.'] }];
  }
  const count = body.match(/\binstances\s*[:=]\s*([^,\s})]+)/);
  const literal = count && /^\d+$/.test(count[1]);
  const n = literal ? Number(count[1]) : 0;
  if (literal && n > 1000 && warnings) {
    warnings.push(`${where}: instances ${n} is above 1000; capped at 1000.`);
  }
  return [
    {
      name: null,
      instanceClass: classOf(body),
      copies: literal ? Math.min(n, 1000) : 2,
      notes: count && !literal ? ['Instance count is not a literal; estimated as 2 instances (CDK default).'] : [],
    },
  ];
}

function scanCdkFile(relPath, rawText, { explicitRegion, asOf = todayIso() }) {
  const lang = relPath.toLowerCase().endsWith('.py') ? 'python' : 'ts';
  const text = stripComments(rawText, lang);
  const findings = [];
  const warnings = [];
  let supported = 0;
  const regionHint = detectCdkRegionHint(text);

  const versionAliases = new Map();
  const verAliasRe = /(?:const\s+|let\s+|var\s+)?([A-Za-z_$][\w$]*)\s*=\s*(?:[A-Za-z_$][\w$]*\.)?(Aurora)?PostgresEngineVersion\.VER_(\d+)(?:_(\d+))?/g;
  let am;
  while ((am = verAliasRe.exec(text))) {
    versionAliases.set(am[1], {
      name: am[1],
      aurora: Boolean(am[2]),
      major: Number(am[3]),
      minor: am[4] != null ? Number(am[4]) : null,
      index: am.index,
      end: am.index + am[0].length,
    });
  }

  const engineAliases = new Map();
  const engineAliasRe = /(?:const\s+|let\s+|var\s+)?([A-Za-z_$][\w$]*)\s*=\s*(?:[A-Za-z_$][\w$]*\.)?(?:DatabaseInstanceEngine\.postgres|DatabaseClusterEngine\.aurora_?[pP]ostgres)\s*\(/g;
  while ((am = engineAliasRe.exec(text))) {
    const open = am.index + am[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) continue;
    const inner = text.slice(open + 1, close);
    const vm = inner.match(/(?<![\w$])(Aurora)?PostgresEngineVersion\.VER_(\d+)(?:_(\d+))?/);
    let info = null;
    let versionAliasName = null;
    if (vm) {
      const aliasInfo = {
        aurora: Boolean(vm[1]),
        major: Number(vm[2]),
        minor: vm[3] != null ? Number(vm[3]) : null,
      };
      info = aliasInfo;
    } else {
      const vref = inner.match(/\bversion\s*[:=]\s*([A-Za-z_$][\w$]*)/);
      if (vref && versionAliases.has(vref[1])) {
        info = versionAliases.get(vref[1]);
        versionAliasName = vref[1];
      }
    }
    engineAliases.set(am[1], {
      name: am[1],
      info,
      versionAliasName,
      start: am.index,
      end: close + 1,
    });
  }

  const constructRe =
    lang === 'ts'
      ? /\bnew\s+(?:[A-Za-z_$][\w$]*\.)*(DatabaseInstance(?:ReadReplica|FromSnapshot)?|DatabaseCluster(?:FromSnapshot)?|ServerlessCluster)\s*\(/g
      : /\b(?:[A-Za-z_][\w]*\.)*(DatabaseInstance(?:ReadReplica|FromSnapshot)?|DatabaseCluster(?:FromSnapshot)?|ServerlessCluster)\s*\(/g;

  const spans = [];
  const consumedVersionAliases = new Set();
  const consumedEngineSpans = [];
  let m;

  while ((m = constructRe.exec(text))) {
    const open = m.index + m[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) continue;
    constructRe.lastIndex = close + 1;
    spans.push({ start: m.index, end: close });

    const constructType = m[1];
    const body = text.slice(open + 1, close);
    const line = lineAt(rawText, m.index);
    const idMatch = body.match(/\b(?:this|self)\s*,\s*['"]([^'"]+)['"]/);
    const id = idMatch ? idMatch[1] : `${constructType}-${line}`;

    let versionInfo = null;
    const vm = body.match(/(?<![\w$])(Aurora)?PostgresEngineVersion\.VER_(\d+)(?:_(\d+))?/);
    if (vm) {
      versionInfo = { aurora: Boolean(vm[1]), major: Number(vm[2]), minor: vm[3] != null ? Number(vm[3]) : null };
    }
    if (!versionInfo) {
      const vref = body.match(/\bversion\s*[:=]\s*([A-Za-z_$][\w$]*)/);
      let aliasName = null;
      if (vref) aliasName = vref[1];
      else if (/\bversion\s*[,})]/.test(body)) aliasName = 'version';
      if (aliasName && versionAliases.has(aliasName)) {
        versionInfo = versionAliases.get(aliasName);
        consumedVersionAliases.add(aliasName);
      }
    }
    if (!versionInfo) {
      for (const [alias, aliasInfo] of engineAliases.entries()) {
        if (!aliasInfo.info) continue;
        const aliasRe = new RegExp(
          `(?:\\bengine\\s*[:=]\\s*${escapeRegExp(alias)}\\b|[{,]\\s*${escapeRegExp(alias)}\\s*[,}])`
        );
        if (aliasRe.test(body)) {
          versionInfo = aliasInfo.info;
          consumedEngineSpans.push({ start: aliasInfo.start, end: aliasInfo.end });
          if (aliasInfo.versionAliasName) consumedVersionAliases.add(aliasInfo.versionAliasName);
          break;
        }
      }
    }

    const hasPgEngine =
      /DatabaseInstanceEngine\.postgres\b|DatabaseClusterEngine\.aurora_?postgres|Engine\.postgres\b|engine\s*[:=]\s*['"]postgres(?:ql)?['"]/i.test(body);

    if (!versionInfo) {
      if (hasPgEngine) {
        warnings.push(
          `${relPath}:${line}: CDK ${constructType} "${id}" uses PostgreSQL but its engine version is not a literal PostgresEngineVersion.VER_* value; skipped.`
        );
      }
      continue;
    }

    const major = versionInfo.major;
    const engineVersion = versionInfo.minor != null ? `${major}.${versionInfo.minor}` : String(major);
    if (major >= 15) {
      supported += 1;
      continue;
    }
    if (major < 11) {
      warnings.push(`${relPath}:${line}: CDK ${constructType} "${id}" uses PostgreSQL ${major}, older than the tracked PG 11-14 calendar; listed here and left out of the sums.`);
    }

    const extendedSupportOff = cdkLifecycleOff(body);
    const instanceClass = cdkInstanceClass(body);
    if (constructType !== 'DatabaseInstance' && versionInfo.aurora) {
      const region = resolveRegion({
        explicitRegion,
        detectedRegion: regionHint,
        detectedSource: `CDK region hint in ${relPath}`,
        warnings,
      });
      findings.push(
        ...auroraClusterFindings({
          id,
          members: cdkClusterMembers(body, constructType, warnings, `${relPath}:${line}: CDK ${constructType} "${id}"`),
          warnings,
          where: `${relPath}:${line}: CDK ${constructType} "${id}"`,
          base: {
            source: 'cdk',
            file: relPath,
            line,
            engineVersion,
            majorVersion: major,
            region,
            extendedSupportOff,
            asOf,
          },
        })
      );
      continue;
    }
    if (lookupVcpu(instanceClass) == null) {
      warnings.push(
        `${relPath}:${line}: CDK ${constructType} "${id}" has unknown or missing instance type${
          instanceClass ? ` "${instanceClass}"` : ''
        }; vCPU count unknown, excluded from totals.`
      );
    }

    const multiMatch = body.match(/multi_?az\s*[:=]\s*(true|false)\b/i);
    const hasMulti = /\bmulti_?az\b\s*[:=]/i.test(body);
    if (hasMulti && !multiMatch) {
      warnings.push(`${relPath}:${line}: CDK ${constructType} "${id}" multiAz could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on.`);
    }
    const multiAz = multiMatch ? multiMatch[1].toLowerCase() === 'true' : false;
    const role = constructType === 'DatabaseInstanceReadReplica' ? 'read-replica' : 'primary';
    const region = resolveRegion({
      explicitRegion,
      detectedRegion: regionHint,
      detectedSource: `CDK region hint in ${relPath}`,
      warnings,
    });

    findings.push(
      createFinding({
        source: 'cdk',
        id,
        file: relPath,
        line,
        engine: 'postgres',
        engineVersion,
        majorVersion: major,
        instanceClass,
        multiAz,
        role,
        region,
        extendedSupportOff,
        notes: [],
        asOf,
      })
    );
  }

  const standaloneRe = /(?<![\w$])(Aurora)?PostgresEngineVersion\.VER_(\d+)(?:_(\d+))?/g;
  let sm;
  while ((sm = standaloneRe.exec(text))) {
    const index = sm.index;
    if (spans.some((span) => index >= span.start && index <= span.end)) continue;
    if (consumedEngineSpans.some((span) => index >= span.start && index <= span.end)) continue;
    let consumedAlias = false;
    for (const aliasName of consumedVersionAliases) {
      const info = versionAliases.get(aliasName);
      if (info && index >= info.index && index <= info.end) {
        consumedAlias = true;
        break;
      }
    }
    if (consumedAlias) continue;

    const aurora = Boolean(sm[1]);
    const constructName = aurora ? 'DatabaseCluster' : 'DatabaseInstance';
    const major = Number(sm[2]);
    const minor = sm[3] != null ? Number(sm[3]) : null;
    const line = lineAt(rawText, index);
    if (major >= 15) {
      supported += 1;
      continue;
    }
    if (major < 11) {
      warnings.push(`${relPath}:${line}: ${aurora ? 'Aurora' : ''}PostgresEngineVersion.VER_${major} is older than the tracked PG 11-14 calendar; listed here and left out of the sums.`);
    }
    const region = resolveRegion({
      explicitRegion,
      detectedRegion: regionHint,
      detectedSource: `CDK region hint in ${relPath}`,
      warnings,
    });
    const versionLabel = minor != null ? `${major}.${minor}` : String(major);
    warnings.push(
      `${relPath}:${line}: ${aurora ? 'Aurora' : ''}PostgresEngineVersion.VER_${major}${minor != null ? `_${minor}` : ''} is outside a ${constructName} construct; instance class and Multi-AZ mode are unknown.`
    );
    findings.push(
      createFinding({
        source: 'cdk',
        id: `cdk-pg${major}-ref-line-${line}`,
        file: relPath,
        line,
        engine: aurora ? 'aurora-postgresql' : 'postgres',
        engineVersion: versionLabel,
        majorVersion: major,
        instanceClass: null,
        multiAz: false,
        role: 'primary',
        region,
        notes: [
          `Version constant found outside a ${constructName} construct; instance class and Multi-AZ mode are unknown.`,
        ],
        asOf,
      })
    );
  }

  return {
    findings,
    warnings,
    scannedPostgres: findings.length + supported,
    supported,
  };
}

// ---------------------------------------------------------------------------
// CloudFormation (YAML and JSON) scanning
// ---------------------------------------------------------------------------

function parseYamlScalar(raw, parameters) {
  const value = String(raw == null ? '' : raw).trim();
  if (value === '') return null;
  const ref = value.match(/^!Ref\s+['"]?([A-Za-z0-9_-]+)['"]?$/);
  if (ref) {
    const name = ref[1];
    if (parameters && Object.prototype.hasOwnProperty.call(parameters, name)) return parameters[name];
    return null;
  }
  if (value.startsWith('!')) return null;
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  return value;
}

function parseYamlParameters(lines) {
  const params = {};
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^Parameters:\s*$/.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) return params;

  let baseIndent = null;
  let current = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const indent = line.match(/^ */)[0].length;
    if (indent === 0) break;
    if (baseIndent == null) baseIndent = indent;
    if (indent === baseIndent) {
      const inlineDefault = line.match(/\bDefault\s*:\s*([^,}]+)/);
      const keyMatch = line.match(/^\s*['"]?([A-Za-z0-9_-]+)['"]?\s*:\s*(.*)$/);
      current = keyMatch ? keyMatch[1] : null;
      if (current && inlineDefault) {
        params[current] = parseYamlScalar(inlineDefault[1], null);
      }
      continue;
    }
    if (current) {
      const dm = line.match(/^\s*Default\s*:\s*(.*)$/);
      if (dm) params[current] = parseYamlScalar(dm[1], null);
    }
  }
  return params;
}

function scanCloudFormationYaml(relPath, rawText, { explicitRegion, asOf = todayIso() }) {
  const text = stripYamlComments(rawText);
  const lines = text.split(/\r?\n/);
  const parameters = parseYamlParameters(lines);
  const findings = [];
  const warnings = [];
  let supported = 0;

  let resStart = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^Resources:\s*$/.test(lines[i])) {
      resStart = i;
      break;
    }
  }
  if (resStart === -1) return { findings, warnings, scannedPostgres: 0, supported: 0 };

  const blocks = [];
  let baseIndent = null;
  let current = null;
  for (let i = resStart + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const indent = line.match(/^ */)[0].length;
    if (indent === 0) break;
    if (baseIndent == null) baseIndent = indent;
    if (indent === baseIndent) {
      if (current) blocks.push(current);
      const keyMatch = line.match(/^\s*['"]?([^'":]+?)['"]?\s*:\s*$/);
      const key = keyMatch ? keyMatch[1].trim() : line.trim().replace(/:$/, '').trim();
      current = { id: key, startLine: i + 1, lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) blocks.push(current);

  for (const block of blocks) {
    let type = null;
    const props = {};
    block.props = props;
    for (const line of block.lines) {
      const tm = line.match(/^\s*Type\s*:\s*(.*?)\s*$/);
      if (tm && type == null) {
        const parsedType = parseYamlScalar(tm[1], parameters);
        type = parsedType != null ? String(parsedType).trim() : null;
        continue;
      }
      const pm = line.match(/^\s*([A-Za-z0-9]+)\s*:\s*(.*?)\s*$/);
      if (pm && CFN_INSTANCE_KEYS.has(pm[1]) && !(pm[1] in props)) {
        props[pm[1]] = pm[2];
      }
    }
    block.type = type;
    const ref = block.lines
      .join('\n')
      .match(/\bDBClusterIdentifier['"]?\s*:\s*(?:!Ref\s+|\{?\s*['"]?Ref['"]?\s*:\s*)['"]?([A-Za-z0-9]+)/);
    const literalRef = parseYamlScalar(props.DBClusterIdentifier, parameters);
    block.clusterRef = ref ? ref[1] : literalRef != null ? String(literalRef) : null;
  }

  for (const block of blocks) {
    const { type, props } = block;
    if (type !== 'AWS::RDS::DBInstance' && type !== 'AWS::RDS::DBCluster') continue;
    const isCluster = type === 'AWS::RDS::DBCluster';

    const engineVal = parseYamlScalar(props.Engine, parameters);
    const isAurora = isAuroraPostgresEngine(engineVal);
    if (!isPostgresEngine(engineVal) && !isAurora) continue;
    const sameCluster = (b) =>
      block.clusterRef != null && (b.id === block.clusterRef || b.clusterRef === block.clusterRef);
    // Aurora instances are reported through their cluster, which owns the version.
    if (isAurora && !isCluster && blocks.some((b) => b.type === 'AWS::RDS::DBCluster' && sameCluster(b))) continue;

    const versionVal = parseYamlScalar(props.EngineVersion, parameters);
    if (versionVal == null) {
      warnings.push(
        `${relPath}:${block.startLine}: CloudFormation resource ${block.id} (${type}) has an unresolved EngineVersion; skipped.`
      );
      continue;
    }
    const engineVersion = String(versionVal).trim();
    const major = parseMajorVersion(engineVersion);
    if (major == null) {
      warnings.push(
        `${relPath}:${block.startLine}: CloudFormation resource ${block.id} has unparseable EngineVersion "${engineVersion}"; skipped.`
      );
      continue;
    }
    if (major >= 15) {
      supported += 1;
      continue;
    }
    if (major < 11) {
      warnings.push(`${relPath}:${block.startLine}: CloudFormation resource ${block.id} uses PostgreSQL ${major}, older than the tracked PG 11-14 calendar; listed here and left out of the sums.`);
    }
    const lifecycleVal = parseYamlScalar(props.EngineLifecycleSupport, parameters);
    const extendedSupportOff = String(lifecycleVal == null ? '' : lifecycleVal).trim() === EXT_SUPPORT_OFF;

    const classRaw = isCluster
      ? props.DBClusterInstanceClass != null
        ? props.DBClusterInstanceClass
        : props.DBInstanceClass
      : props.DBInstanceClass;
    if (isAurora && isCluster) {
      const ownId = parseYamlScalar(props.DBClusterIdentifier, parameters);
      findings.push(
        ...auroraClusterFindings({
          id: ownId != null && String(ownId).trim() !== '' ? String(ownId).trim() : block.id,
          members: blocks
            .filter(
              (b) =>
                b.type === 'AWS::RDS::DBInstance' &&
                b.clusterRef != null &&
                (b.clusterRef === block.id || b.clusterRef === block.clusterRef)
            )
            .map((b) => {
              const cls = parseYamlScalar(b.props.DBInstanceClass, parameters);
              return { name: b.id, instanceClass: cls != null ? String(cls).trim() : null };
            }),
          warnings,
          where: `${relPath}:${block.startLine}: CloudFormation resource ${block.id}`,
          base: {
            source: 'cloudformation',
            file: relPath,
            line: block.startLine,
            engineVersion,
            majorVersion: major,
            region: resolveRegion({ explicitRegion, warnings }),
            extendedSupportOff,
            asOf,
          },
        })
      );
      continue;
    }
    const classVal = parseYamlScalar(classRaw, parameters);
    const instanceClass = classVal != null ? String(classVal).trim() : null;
    if (lookupVcpu(instanceClass) == null) {
      warnings.push(classWarning(`${relPath}:${block.startLine}: CloudFormation resource ${block.id}`, instanceClass, 'DBInstanceClass'));
    }

    const multiRaw = props.MultiAZ;
    const multiVal = parseYamlScalar(multiRaw, parameters);
    const multiReadable =
      multiVal === true || multiVal === false || (typeof multiVal === 'string' && /^(true|false)$/i.test(multiVal.trim()));
    if (!isCluster && !isAurora && multiRaw != null && String(multiRaw).trim() !== '' && !multiReadable) {
      warnings.push(`${relPath}:${block.startLine}: CloudFormation resource ${block.id} MultiAZ could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on.`);
    }
    const multiAz = isCluster ? true : multiReadable && (multiVal === true || String(multiVal).toLowerCase() === 'true');
    const role = isAurora
      ? 'cluster-instance'
      : !isCluster && props.SourceDBInstanceIdentifier != null
        ? 'read-replica'
        : 'primary';

    const idRaw = isCluster
      ? props.DBClusterIdentifier != null
        ? props.DBClusterIdentifier
        : props.DBInstanceIdentifier
      : props.DBInstanceIdentifier != null
        ? props.DBInstanceIdentifier
        : props.DBClusterIdentifier;
    const idVal = parseYamlScalar(idRaw, parameters);
    const id =
      idVal != null && String(idVal).trim() !== '' ? String(idVal).trim() : block.id;
    const region = resolveRegion({ explicitRegion, warnings });

    const notes = [];
    if (isCluster) {
      notes.push('CloudFormation AWS::RDS::DBCluster with Engine postgres is an RDS Multi-AZ DB cluster; billed as 3 DB instances.');
    }

    findings.push(
      createFinding({
        source: 'cloudformation',
        id,
        file: relPath,
        line: block.startLine,
        engine: isAurora ? 'aurora-postgresql' : 'postgres',
        engineVersion,
        majorVersion: major,
        instanceClass,
        multiAz,
        role,
        region,
        billingMultiplier: isCluster ? 3 : undefined,
        extendedSupportOff,
        notes,
        asOf,
      })
    );
  }

  return {
    findings,
    warnings,
    scannedPostgres: findings.length + supported,
    supported,
  };
}

function resolveCfnJsonValue(value, parameters, depth = 0) {
  if (depth > 6 || value == null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return null;
  if (typeof value === 'object') {
    if (Object.prototype.hasOwnProperty.call(value, 'Ref')) {
      const name = value.Ref;
      if (typeof name === 'string' && parameters && Object.prototype.hasOwnProperty.call(parameters, name)) {
        return parameters[name];
      }
      return null;
    }
    if (Array.isArray(value['Fn::If']) && value['Fn::If'].length >= 2) {
      return resolveCfnJsonValue(value['Fn::If'][1], parameters, depth + 1);
    }
  }
  return null;
}

function scanCloudFormationJson(relPath, rawText, { explicitRegion, asOf = todayIso() }) {
  const empty = { findings: [], warnings: [], scannedPostgres: 0, supported: 0 };
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    if (/AWS::RDS|AWSTemplateFormatVersion/.test(rawText)) {
      return {
        findings: [],
        warnings: [`${relPath}: JSON file has CloudFormation markers but could not be parsed; skipped.`],
        scannedPostgres: 0,
        supported: 0,
      };
    }
    return empty;
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !parsed.Resources ||
    typeof parsed.Resources !== 'object' ||
    Array.isArray(parsed.Resources)
  ) {
    return empty;
  }

  const findings = [];
  const warnings = [];
  let supported = 0;

  const parameters = {};
  if (parsed.Parameters && typeof parsed.Parameters === 'object' && !Array.isArray(parsed.Parameters)) {
    for (const [name, param] of Object.entries(parsed.Parameters)) {
      if (param && typeof param === 'object' && Object.prototype.hasOwnProperty.call(param, 'Default')) {
        parameters[name] = param.Default;
      }
    }
  }

  const clusterRefOf = (resource) => {
    const raw = resource && resource.Properties && resource.Properties.DBClusterIdentifier;
    if (raw && typeof raw === 'object' && typeof raw.Ref === 'string') return raw.Ref;
    return raw != null ? resolveCfnJsonValue(raw, parameters) : null;
  };
  const resources = Object.entries(parsed.Resources);
  const ofType = (type) => resources.filter(([, r]) => r && typeof r === 'object' && r.Type === type);

  for (const [logicalId, resource] of resources) {
    if (!resource || typeof resource !== 'object') continue;
    const type = resource.Type;
    if (type !== 'AWS::RDS::DBInstance' && type !== 'AWS::RDS::DBCluster') continue;
    const isCluster = type === 'AWS::RDS::DBCluster';
    const props =
      resource.Properties && typeof resource.Properties === 'object' && !Array.isArray(resource.Properties)
        ? resource.Properties
        : {};

    const engineVal = resolveCfnJsonValue(props.Engine, parameters);
    const isAurora = isAuroraPostgresEngine(engineVal);
    if (!isPostgresEngine(engineVal) && !isAurora) continue;
    const ownRef = clusterRefOf(resource);
    // Aurora instances are reported through their cluster, which owns the version.
    if (
      isAurora &&
      !isCluster &&
      ownRef != null &&
      ofType('AWS::RDS::DBCluster').some(([id, r]) => id === ownRef || clusterRefOf(r) === ownRef)
    ) {
      continue;
    }

    const versionVal = resolveCfnJsonValue(props.EngineVersion, parameters);
    if (versionVal == null) {
      const idx = Math.max(0, rawText.indexOf(`"${logicalId}"`));
      warnings.push(
        `${relPath}:${lineAt(rawText, idx)}: CloudFormation resource ${logicalId} (${type}) has an unresolved EngineVersion; skipped.`
      );
      continue;
    }
    const engineVersion = String(versionVal).trim();
    const major = parseMajorVersion(engineVersion);
    const idx = Math.max(0, rawText.indexOf(`"${logicalId}"`));
    const line = lineAt(rawText, idx);
    if (major == null) {
      warnings.push(
        `${relPath}:${line}: CloudFormation resource ${logicalId} has unparseable EngineVersion "${engineVersion}"; skipped.`
      );
      continue;
    }
    if (major >= 15) {
      supported += 1;
      continue;
    }
    if (major < 11) {
      warnings.push(`${relPath}:${line}: CloudFormation resource ${logicalId} uses PostgreSQL ${major}, older than the tracked PG 11-14 calendar; listed here and left out of the sums.`);
    }
    const lifecycleVal = resolveCfnJsonValue(props.EngineLifecycleSupport, parameters);
    const extendedSupportOff = String(lifecycleVal == null ? '' : lifecycleVal).trim() === EXT_SUPPORT_OFF;

    const classRaw = isCluster
      ? props.DBClusterInstanceClass != null
        ? props.DBClusterInstanceClass
        : props.DBInstanceClass
      : props.DBInstanceClass;
    if (isAurora && isCluster) {
      const ownId = resolveCfnJsonValue(props.DBClusterIdentifier, parameters);
      findings.push(
        ...auroraClusterFindings({
          id: ownId != null && String(ownId).trim() !== '' ? String(ownId).trim() : logicalId,
          members: ofType('AWS::RDS::DBInstance')
            .filter(([, r]) => {
              const ref = clusterRefOf(r);
              return ref != null && (ref === logicalId || ref === ownRef);
            })
            .map(([id, r]) => {
              const cls = resolveCfnJsonValue(r.Properties.DBInstanceClass, parameters);
              return { name: id, instanceClass: cls != null ? String(cls).trim() : null };
            }),
          warnings,
          where: `${relPath}:${line}: CloudFormation resource ${logicalId}`,
          base: {
            source: 'cloudformation',
            file: relPath,
            line,
            engineVersion,
            majorVersion: major,
            region: resolveRegion({ explicitRegion, warnings }),
            extendedSupportOff,
            asOf,
          },
        })
      );
      continue;
    }
    const classVal = resolveCfnJsonValue(classRaw, parameters);
    const instanceClass = classVal != null ? String(classVal).trim() : null;
    if (lookupVcpu(instanceClass) == null) {
      warnings.push(classWarning(`${relPath}:${line}: CloudFormation resource ${logicalId}`, instanceClass, 'DBInstanceClass'));
    }

    const multiRaw = props.MultiAZ;
    const multiVal = resolveCfnJsonValue(multiRaw, parameters);
    const multiReadable =
      typeof multiVal === 'boolean' || (typeof multiVal === 'string' && /^(true|false)$/i.test(multiVal.trim()));
    if (!isCluster && !isAurora && multiRaw != null && !multiReadable) {
      warnings.push(`${relPath}:${line}: CloudFormation resource ${logicalId} MultiAZ could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on.`);
    }
    const multiAz = isCluster ? true : multiReadable && (multiVal === true || String(multiVal).toLowerCase() === 'true');
    const role = isAurora
      ? 'cluster-instance'
      : !isCluster && props.SourceDBInstanceIdentifier != null
        ? 'read-replica'
        : 'primary';

    const idRaw = isCluster
      ? props.DBClusterIdentifier != null
        ? props.DBClusterIdentifier
        : props.DBInstanceIdentifier
      : props.DBInstanceIdentifier != null
        ? props.DBInstanceIdentifier
        : props.DBClusterIdentifier;
    const idVal = resolveCfnJsonValue(idRaw, parameters);
    const id = idVal != null && String(idVal).trim() !== '' ? String(idVal).trim() : logicalId;
    const region = resolveRegion({ explicitRegion, warnings });

    const notes = [];
    if (isCluster) {
      notes.push('CloudFormation AWS::RDS::DBCluster with Engine postgres is an RDS Multi-AZ DB cluster; billed as 3 DB instances.');
    }

    findings.push(
      createFinding({
        source: 'cloudformation',
        id,
        file: relPath,
        line,
        engine: isAurora ? 'aurora-postgresql' : 'postgres',
        engineVersion,
        majorVersion: major,
        instanceClass,
        multiAz,
        role,
        region,
        billingMultiplier: isCluster ? 3 : undefined,
        extendedSupportOff,
        notes,
        asOf,
      })
    );
  }

  return {
    findings,
    warnings,
    scannedPostgres: findings.length + supported,
    supported,
  };
}

function scanCloudFormationFile(relPath, rawText, options) {
  if (relPath.toLowerCase().endsWith('.json')) {
    return scanCloudFormationJson(relPath, rawText, options);
  }
  return scanCloudFormationYaml(relPath, rawText, options);
}

// ---------------------------------------------------------------------------
// Repository walker
// ---------------------------------------------------------------------------

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.terraform',
  '.terragrunt-cache',
  'dist',
  'build',
  'out',
  'coverage',
  'cdk.out',
  '.cdk.staging',
  '__pycache__',
  '.venv',
  'venv',
  '.next',
  '.turbo',
  '.cache',
]);

function walkRepo(root) {
  const files = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      let kind = null;
      if (lower.endsWith('.tf')) kind = 'terraform';
      else if (lower.endsWith('.ts') && !lower.endsWith('.d.ts')) kind = 'cdk';
      else if (lower.endsWith('.py')) kind = 'cdk';
      else if (lower.endsWith('.yml') || lower.endsWith('.yaml') || lower.endsWith('.json')) {
        kind = 'cloudformation';
      }
      if (kind) files.push({ path: full, kind });
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function auditRepo(repoArg, { explicitRegion, asOf = todayIso() }) {
  const root = path.resolve(repoArg);
  let stat;
  try {
    stat = fs.statSync(root);
  } catch (err) {
    throw new UsageError(`Cannot access repository "${repoArg}": ${err.message}`);
  }
  if (!stat.isDirectory()) {
    throw new UsageError(`--repo path is not a directory: ${repoArg}`);
  }

  const files = walkRepo(root);
  const warnings = [];
  const findings = [];
  let supported = 0;
  let scannedPostgres = 0;
  const byKind = { terraform: 0, cdk: 0, cloudformation: 0 };

  const loaded = [];
  for (const file of files) {
    let text;
    const isJson = file.path.toLowerCase().endsWith('.json');
    try {
      const st = fs.statSync(file.path);
      if (st.size > 5 * 1024 * 1024) {
        warnings.push(`Skipped ${path.relative(root, file.path)}: file is larger than 5 MB${isJson ? '; skipped.' : '.'}`);
        continue;
      }
      text = fs.readFileSync(file.path, 'utf8');
    } catch (err) {
      warnings.push(`Could not read ${path.relative(root, file.path)}: ${err.message}${isJson ? '; skipped.' : ''}`);
      continue;
    }
    byKind[file.kind] += 1;
    const rel = path.relative(root, file.path).split(path.sep).join('/');
    loaded.push({ rel, text, kind: file.kind });
  }

  const tfDirs = new Map();
  for (const { rel, text, kind } of loaded) {
    if (kind !== 'terraform') continue;
    const dir = path.posix.dirname(rel);
    if (!tfDirs.has(dir)) tfDirs.set(dir, []);
    tfDirs.get(dir).push(text);
  }
  for (const [dir, texts] of tfDirs) tfDirs.set(dir, buildTerraformContext(texts));
  const contextFor = (rel) => tfDirs.get(path.posix.dirname(rel));
  // First pass only collects local modules whose callers already set the version.
  const overriddenDirs = new Set();
  for (const { rel, text, kind } of loaded) {
    if (kind !== 'terraform') continue;
    const { localModuleDirs } = scanTerraformFile(rel, text, { explicitRegion, context: contextFor(rel), tfDirs, asOf });
    for (const dir of localModuleDirs) overriddenDirs.add(dir);
  }

  for (const { rel, text, kind } of loaded) {
    let result;
    try {
      if (kind === 'terraform') {
        result = scanTerraformFile(rel, text, { explicitRegion, context: contextFor(rel), overriddenDirs, tfDirs, asOf });
      }
      else if (kind === 'cdk') result = scanCdkFile(rel, text, { explicitRegion, asOf });
      else result = scanCloudFormationFile(rel, text, { explicitRegion, asOf });
    } catch (err) {
      if (err instanceof UsageError) throw err;
      warnings.push(`Skipped ${rel}: ${err.message}`);
      continue;
    }
    findings.push(...result.findings);
    warnings.push(...result.warnings);
    supported += result.supported || 0;
    scannedPostgres += result.scannedPostgres || 0;
  }

  const totalFiles = byKind.terraform + byKind.cdk + byKind.cloudformation;
  const stats = {
    supportedInstances: supported,
    scannedInstances: scannedPostgres,
    defaultRegion: explicitRegion || undefined,
  };
  if (!stats.defaultRegion) {
    const env = envRegion();
    stats.defaultRegion = env && PRICING[env] ? env : 'us-east-1';
  }

  return buildResult({
    mode: 'repo',
    source: {
      mode: 'repo',
      target: repoArg,
      path: root,
      filesScanned: { total: totalFiles, byKind },
    },
    findings,
    warnings,
    stats,
    asOf,
  });
}

// ---------------------------------------------------------------------------
// Report renderers
// ---------------------------------------------------------------------------

// PostgreSQL was seen but its version could not be read, so "clean" would be a guess.
function isInconclusive(result) {
  return !result.summary.exposureFound && result.warnings.some((w) => w.endsWith('; skipped.'));
}

function renderTerminal(result) {
  const lines = [];
  const s = result.summary;
  lines.push(`${TOOL} v${result.version}`);
  if (result.mode === 'rds-json') {
    lines.push(`Source: AWS RDS JSON (${result.source.target})`);
  } else {
    lines.push(`Source: IaC repo (${result.source.target})`);
    const f = result.source.filesScanned;
    if (f) {
      lines.push(
        `Scanned files: ${f.total} (${f.byKind.terraform || 0} Terraform, ${f.byKind.cdk || 0} CDK, ${f.byKind.cloudformation || 0} CloudFormation)`
      );
    }
  }
  lines.push(`Region(s): ${result.regions.join(', ')}`);
  lines.push(
    `PostgreSQL instances scanned: ${s.scannedInstances} (${s.supportedInstances} on PostgreSQL 15+)`
  );
  lines.push('');

  if (!s.exposureFound) {
    lines.push(
      isInconclusive(result)
        ? 'INCONCLUSIVE: no exposure confirmed, but some PostgreSQL resources could not be checked. See warnings.'
        : 'CLEAN: no PostgreSQL 11-14 Extended Support surcharge exposure found.'
    );
  } else {
    if (s.incurringInstances > 0) {
      lines.push(
        `EXPOSURE FOUND: ${s.incurringInstances} PostgreSQL 11-14 instance(s) will incur RDS Extended Support charges if not upgraded.`
      );
    } else {
      lines.push(`NO ACTIVE EXTENDED SUPPORT CHARGE: ${s.exposedInstances} PostgreSQL instance(s) listed, see notes.`);
    }
    if (s.endedInstances > 0) {
      lines.push(`Extended Support ended for ${s.endedInstances} instance(s): cost $0, look at them today.`);
    }
    if (s.extendedSupportOff > 0) {
      lines.push(`Extended Support switched off for ${s.extendedSupportOff} instance(s), not in totals.`);
    }
    lines.push(`Billable vCPUs: ${s.pricedInstances === 0 ? 'not known, see below' : fmtInt(s.billableVcpus)}`);
    if (s.pricedInstances === 0) {
      lines.push('Year 1-2: not known, see below');
      lines.push('Year 3:   not known, see below');
      lines.push(`Still to pay until Extended Support ends (counted from ${s.asOf}): not known, see below`);
    } else {
      const tail = s.unpricedInstances > 0 ? ` (${s.unpricedInstances} instance(s) left out, no price for them)` : '';
      lines.push(`Year 1-2: ${fmtUsd(s.monthlyYear12)}/mo | ${fmtUsd(s.annualYear12)}/yr`);
      lines.push(`Year 3:   ${fmtUsd(s.monthlyYear3)}/mo | ${fmtUsd(s.annualYear3)}/yr (about 2x rate)`);
      lines.push(`Still to pay until Extended Support ends (counted from ${s.asOf}): ${fmtUsd(s.remainingTotal)}${tail}`);
    }
    if (s.unknownVcpuInstances > 0) {
      lines.push(`Instances with unknown vCPU excluded from totals: ${s.unknownVcpuInstances}`);
    }
    lines.push('');
    lines.push('Exposure detail:');
    for (const f of result.instances) {
      const location = f.file ? `${f.file}${f.line != null ? `:${f.line}` : ''}` : '';
      const classLabel = f.instanceClass || 'unknown class';
      const vcpuLabel =
        f.billableVcpus != null
          ? `${fmtInt(f.billableVcpus)} billable vCPU`
          : f.vcpus != null
            ? `${fmtInt(f.vcpus)} vCPU, not priced`
            : 'vCPU unknown';
      lines.push(
        `  - [${f.source}] ${f.id} | ${engineLabel(f)} ${f.engineVersion} | ${classLabel} | ${billingLabel(f)} | ${vcpuLabel} | ${f.region}`
      );
      if (typeof f.remainingTotal === 'number') {
        lines.push(
          `    Monthly: ${fmtUsd(f.monthlyYear12)} Y1-2, ${fmtUsd(f.monthlyYear3)} Y3 | Annual: ${fmtUsd(f.annualYear12)} Y1-2, ${fmtUsd(f.annualYear3)} Y3 | Still to pay: ${fmtUsd(f.remainingTotal)}`
        );
      }
      if (location) lines.push(`    Location: ${location}`);
      for (const note of f.notes || []) lines.push(`    Note: ${note}`);
    }
  }

  if (result.warnings && result.warnings.length > 0) {
    lines.push('');
    lines.push(`Warnings (${result.warnings.length}):`);
    for (const w of result.warnings) lines.push(`  - ${w}`);
  }
  if (s.exposureFound) lines.push('', 'Free calculator, and a written upgrade plan if you want one: https://ackly.app/rds/');

  return `${lines.join('\n')}\n`;
}

function renderMarkdown(result) {
  const lines = [];
  const s = result.summary;
  const reportDate = String(result.generatedAt || '').slice(0, 10);
  const fmtUsdOrNa = (n) => (typeof n === 'number' ? fmtUsd(n) : 'n/a');
  const priced = s.pricedInstances > 0;

  lines.push('# AWS RDS PostgreSQL Extended Support Surcharge Exposure');
  lines.push('');
  lines.push(`Report date: ${reportDate}`);
  lines.push('');
  lines.push(`As of: ${result.asOf}`);
  lines.push('');
  lines.push(
    `Source: ${
      result.mode === 'rds-json'
        ? `AWS CLI describe-db-instances JSON (${result.source.target})`
        : `IaC repository (${result.source.target})`
    }`
  );
  lines.push('');
  lines.push(`Region(s): ${result.regions.join(', ')}`);
  lines.push('');
  lines.push('## Executive summary');
  lines.push('');
  if (s.exposureFound) {
    if (s.incurringInstances > 0) {
      lines.push(
        `Exposure found: ${s.incurringInstances} PostgreSQL 11-14 instance(s) in ${result.regions.join(', ')}. If left unupgraded, these instances will incur RDS Extended Support surcharges.`
      );
    } else {
      lines.push(
        `No active Extended Support charge: ${s.exposedInstances} PostgreSQL instance(s) listed in ${result.regions.join(', ')}, see notes.`
      );
    }
    if (s.endedInstances > 0) {
      lines.push('');
      lines.push(`Extended Support ended for ${s.endedInstances} instance(s): cost $0, look at them today.`);
    }
    if (s.extendedSupportOff > 0) {
      lines.push('');
      lines.push(`Extended Support switched off for ${s.extendedSupportOff} instance(s), not included in totals.`);
    }
  } else {
    lines.push(
      `No exposure found. Scanned ${s.scannedInstances} PostgreSQL instance(s); ${s.supportedInstances} are on PostgreSQL 15 or newer and none are on PostgreSQL 11-14.`
    );
    if (isInconclusive(result)) {
      lines.push('');
      lines.push('Inconclusive: some PostgreSQL resources could not be checked. See warnings.');
    }
  }
  lines.push('');

  if (s.exposureFound) {
    lines.push('| Metric | Year 1-2 rate | Year 3 rate (about 2x) |');
    lines.push('| --- | ---: | ---: |');
    lines.push(`| Exposed instances | ${s.exposedInstances} | ${s.exposedInstances} |`);
    lines.push(`| Priced instances | ${s.pricedInstances} | ${s.pricedInstances} |`);
    lines.push(`| Unpriced instances | ${s.unpricedInstances} | ${s.unpricedInstances} |`);
    if (s.extendedSupportOff > 0) {
      lines.push(`| Extended Support switched off | ${s.extendedSupportOff} | ${s.extendedSupportOff} |`);
    }
    const billable = priced ? fmtInt(s.billableVcpus) : 'not known';
    lines.push(`| Billable vCPUs | ${billable} | ${billable} |`);
    lines.push(
      `| Monthly surcharge | ${priced ? fmtUsd(s.monthlyYear12) : 'not known'} | ${priced ? fmtUsd(s.monthlyYear3) : 'not known'} |`
    );
    lines.push(
      `| Annual surcharge | ${priced ? fmtUsd(s.annualYear12) : 'not known'} | ${priced ? fmtUsd(s.annualYear3) : 'not known'} |`
    );
    lines.push('');
    if (!priced) {
      lines.push(`**Still to pay until Extended Support ends (counted from ${result.asOf}): not known, see below**`);
    } else {
      const tail = s.unpricedInstances > 0 ? ` (${s.unpricedInstances} instance(s) left out, no price for them)` : '';
      lines.push(`**Still to pay until Extended Support ends (counted from ${result.asOf}): ${fmtUsd(s.remainingTotal)}${tail}**`);
    }
    lines.push('');
    lines.push('Rates are in USD per billable vCPU-hour. Reserved Instance discounts do not apply to RDS Extended Support.');
    lines.push('');
    lines.push('## Exposure detail');
    lines.push('');
    lines.push(
      '| Instance | Source | Version | Instance class | Billing | Region | Billable vCPUs | Monthly Y1-2 | Monthly Y3 | Annual Y1-2 | Annual Y3 | Still to pay |'
    );
    lines.push('| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const f of result.instances) {
      const location = f.file ? `${f.file}${f.line != null ? `:${f.line}` : ''}` : '';
      const src = location ? `${f.source} (${location})` : f.source;
      lines.push(
        `| ${mdCell(f.id)} | ${mdCell(src)} | ${engineLabel(f)} ${mdCell(f.engineVersion)} | ${mdCell(
          f.instanceClass || 'unknown'
        )} | ${mdCell(billingLabel(f))} | ${mdCell(f.region)} | ${
          f.billableVcpus == null ? (f.vcpus == null ? 'unknown' : 'not priced') : fmtInt(f.billableVcpus)
        } | ${fmtUsdOrNa(f.monthlyYear12)} | ${fmtUsdOrNa(f.monthlyYear3)} | ${fmtUsdOrNa(
          f.annualYear12
        )} | ${fmtUsdOrNa(f.annualYear3)} | ${fmtUsdOrNa(f.remainingTotal)} |`
      );
    }
    lines.push('');
    const noted = result.instances.filter((f) => f.notes && f.notes.length > 0);
    if (noted.length > 0) {
      lines.push('### Instance notes');
      lines.push('');
      for (const f of noted) {
        for (const note of f.notes) lines.push(`- **${f.id}**: ${note}`);
      }
      lines.push('');
    }
  } else {
    lines.push(
      `Scanned: ${s.scannedInstances} PostgreSQL instance(s), ${s.supportedInstances} on PostgreSQL 15 or newer.`
    );
    lines.push('');
  }

  lines.push('## Pricing basis');
  lines.push('');
  lines.push('| Region | Name | Year 1-2 rate per vCPU-hour | Year 3 rate per vCPU-hour |');
  lines.push('| --- | --- | ---: | ---: |');
  for (const region of result.regions) {
    const p = PRICING[region];
    lines.push(
      `| ${region} | ${mdCell(p.label)} | ${fmtRate(p.ratePerVcpuHourYear12)} | ${fmtRate(
        p.ratePerVcpuHourYear3
      )} |`
    );
  }
  lines.push('');
  lines.push('| Billing rule | Treatment |');
  lines.push('| --- | --- |');
  lines.push('| Aurora PostgreSQL instance | 1x instance vCPU count per cluster instance, same vCPU rates |');
  lines.push('| Aurora Serverless v2 | Billed per ACU-hour consumed, excluded from totals |');
  lines.push('| Single-AZ primary | 1x instance vCPU count |');
  lines.push('| Multi-AZ primary | 2x instance vCPU count (primary plus standby) |');
  lines.push('| Read replica | 1x instance vCPU count per replica |');
  lines.push('| Multi-AZ read replica | 2x instance vCPU count (replica plus standby) |');
  lines.push('| Multi-AZ DB cluster | 3x instance vCPU count (writer plus two read standbys) |');
  lines.push('| Multi-AZ DB cluster member (JSON) | 1x instance vCPU count per DB instance row |');
  lines.push('| Extended Support switched off | Listed, not included in any money sum |');
  lines.push('| Hours | 730 per month, 8,760 per year |');
  lines.push('| Remaining total | Months at the Year 1-2 rate plus months at the Year 3 rate from the as-of date until Extended Support ends; a month already begun counts by days left |');
  lines.push('');
  lines.push('## Extended Support calendar');
  lines.push('');
  lines.push(
    '| Engine version | Standard support ends | Extended Support charges start | Year 3 rate starts | Extended Support ends |'
  );
  lines.push('| --- | --- | --- | --- | --- |');
  for (const major of [11, 12, 13, 14]) {
    const c = CALENDAR[major];
    lines.push(
      `| PostgreSQL ${major} | ${fmtDate(c.standardSupportEnds)} | ${fmtDate(
        c.extendedSupportStarts
      )} | ${fmtDate(c.year3Starts)} | ${fmtDate(c.extendedSupportEnds)} |`
    );
  }
  lines.push('');
  lines.push('The same dates apply to Aurora PostgreSQL 11-14.');
  lines.push('');
  lines.push('PostgreSQL 15 and newer are outside the scope of this audit and exit with code 0.');
  lines.push('');
  if (result.warnings && result.warnings.length > 0) {
    lines.push('## Warnings');
    lines.push('');
    for (const w of result.warnings) lines.push(`- ${w}`);
    lines.push('');
  }
  lines.push('## Recommended actions');
  lines.push('');
  lines.push(
    '1. Upgrade exposed instances to a supported major version, PostgreSQL 16 or 17, before the Extended Support start date for their version.'
  );
  lines.push(
    '2. Prioritize Multi-AZ primaries and the largest instance classes, which carry the largest surcharge.'
  );
  lines.push('3. Include every read replica in the upgrade plan; each replica is billed separately.');
  lines.push(
    '4. Use RDS Blue/Green Deployments or a tested dump and restore to limit downtime during the major version upgrade.'
  );
  lines.push(
    '5. Reserved Instance discounts do not apply to RDS Extended Support charges (https://aws.amazon.com/rds/postgresql/pricing/).'
  );
  lines.push(
    '6. Review Terraform, CDK and CloudFormation defaults so new PostgreSQL 11-14 instances cannot be created after the cutoff.'
  );
  lines.push('');

  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// CLI argument parsing and entry point
// ---------------------------------------------------------------------------

function readOptionValue(argv, index, arg, name) {
  const eq = arg.indexOf('=');
  if (eq !== -1) {
    const value = arg.slice(eq + 1);
    if (!value) throw new UsageError(`${name} requires a value.`);
    return { value, nextIndex: index };
  }
  const next = argv[index + 1];
  if (next == null || (next.startsWith('-') && next !== '-')) {
    throw new UsageError(`${name} requires a value.`);
  }
  return { value: next, nextIndex: index + 1 };
}

function parseArgs(argv) {
  const opts = {
    rdsJson: null,
    repo: null,
    region: null,
    asOf: null,
    md: false,
    json: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--md') opts.md = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '-V' || arg === '--version') opts.version = true;
    else if (arg === '--rds-json' || arg.startsWith('--rds-json=')) {
      if (opts.rdsJson != null) throw new UsageError('--rds-json may only be given once.');
      const read = readOptionValue(argv, i, arg, '--rds-json');
      opts.rdsJson = read.value;
      i = read.nextIndex;
    } else if (arg === '--repo' || arg.startsWith('--repo=')) {
      if (opts.repo != null) throw new UsageError('--repo may only be given once.');
      const read = readOptionValue(argv, i, arg, '--repo');
      opts.repo = read.value;
      i = read.nextIndex;
    } else if (arg === '--region' || arg.startsWith('--region=')) {
      if (opts.region != null) throw new UsageError('--region may only be given once.');
      const read = readOptionValue(argv, i, arg, '--region');
      opts.region = read.value;
      i = read.nextIndex;
    } else if (arg === '--as-of' || arg.startsWith('--as-of=')) {
      if (opts.asOf != null) throw new UsageError('--as-of may only be given once.');
      const read = readOptionValue(argv, i, arg, '--as-of');
      opts.asOf = read.value;
      i = read.nextIndex;
    } else if (arg.startsWith('-')) {
      throw new UsageError(`Unknown option: ${arg}`);
    } else {
      if (opts.rdsJson != null) throw new UsageError('Do not combine --rds-json with a repository path.');
      if (opts.repo != null) throw new UsageError(`Unexpected extra argument: ${arg}`);
      opts.repo = arg;
    }
  }

  if (opts.help || opts.version) return opts;
  if (opts.md && opts.json) throw new UsageError('Choose either --md or --json, not both.');
  if (opts.rdsJson != null && opts.repo != null) {
    throw new UsageError('Choose either --rds-json or --repo, not both.');
  }
  if (opts.rdsJson == null && opts.repo == null) {
    throw new UsageError('Provide --rds-json <file|-> or --repo <dir>.');
  }
  if (opts.region != null) {
    opts.region = validateRegionValue(opts.region, '--region');
  }
  if (opts.asOf != null && !parseIsoDate(opts.asOf)) {
    throw new UsageError(`Invalid --as-of date "${opts.asOf}"; expected a real date in YYYY-MM-DD format.`);
  }
  return opts;
}

async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`Error: ${err.message}\n\n${USAGE}\n`);
      return 2;
    }
    throw err;
  }

  if (opts.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (opts.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  let result;
  try {
    if (opts.rdsJson != null) {
      let text;
      let label;
      if (opts.rdsJson === '-') {
        label = '<stdin>';
        try {
          text = fs.readFileSync(0, 'utf8');
        } catch (err) {
          throw new UsageError(`Could not read JSON from stdin: ${err.message}`);
        }
      } else {
        label = opts.rdsJson;
        try {
          const st = fs.statSync(opts.rdsJson);
          if (!st.isFile()) throw new Error('not a file');
          text = fs.readFileSync(opts.rdsJson, 'utf8');
        } catch (err) {
          throw new UsageError(`Could not read --rds-json file "${opts.rdsJson}": ${err.message}`);
        }
      }
      result = auditRdsJson(text, { label, explicitRegion: opts.region, asOf: opts.asOf || todayIso() });
    } else {
      result = auditRepo(opts.repo, { explicitRegion: opts.region, asOf: opts.asOf || todayIso() });
    }
  } catch (err) {
    if (err instanceof UsageError) {
      process.stderr.write(`Error: ${err.message}\n`);
      return 2;
    }
    process.stderr.write(`Error: ${err && err.message ? err.message : String(err)}\n`);
    return 2;
  }

  const output = opts.json
    ? `${JSON.stringify(result, null, 2)}\n`
    : opts.md
      ? renderMarkdown(result)
      : renderTerminal(result);
  process.stdout.write(output);
  if (result.summary.exposureFound) return 1;
  if (isInconclusive(result)) return 3;
  return 0;
}

module.exports = {
  TOOL,
  VERSION,
  PRICING,
  SUPPORTED_REGIONS,
  CALENDAR,
  VCPU_TABLE,
  HOURS_PER_MONTH,
  HOURS_PER_YEAR,
  UsageError,
  lookupVcpu,
  getPricing,
  parseMajorVersion,
  parseIsoDate,
  countMonths,
  todayIso,
  billingLabel,
  createFinding,
  buildResult,
  auditRdsJson,
  auditRepo,
  scanTerraformFile,
  scanCdkFile,
  scanCloudFormationFile,
  stripComments,
  renderTerminal,
  renderMarkdown,
  parseArgs,
  main,
};

if (require.main === module) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`Error: ${err && err.stack ? err.stack : String(err)}\n`);
      process.exitCode = 2;
    });
}
