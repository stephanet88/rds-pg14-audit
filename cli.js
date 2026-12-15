#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TOOL = 'rds-pg14-audit';
const VERSION = '1.0.0';
const HOURS_PER_MONTH = 730;
const HOURS_PER_YEAR = 8760;

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

// USD per billable vCPU-hour. Year 3 is exactly 2x the Year 1-2 rate.
const PRICING = {
  'us-east-1': {
    label: 'US East (N. Virginia)',
    ratePerVcpuHourYear12: 0.100,
    ratePerVcpuHourYear3: 0.200,
  },
  'us-west-2': {
    label: 'US West (Oregon)',
    ratePerVcpuHourYear12: 0.100,
    ratePerVcpuHourYear3: 0.200,
  },
  'eu-west-1': {
    label: 'Europe (Ireland)',
    ratePerVcpuHourYear12: 0.112,
    ratePerVcpuHourYear3: 0.224,
  },
  'eu-central-1': {
    label: 'Europe (Frankfurt)',
    ratePerVcpuHourYear12: 0.122,
    ratePerVcpuHourYear3: 0.244,
  },
};

const SUPPORTED_REGIONS = Object.keys(PRICING);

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

const SIZE_VCPUS = {
  micro: 2,
  small: 2,
  medium: 2,
  large: 2,
  xlarge: 4,
  '2xlarge': 8,
  '4xlarge': 16,
  '8xlarge': 32,
  '12xlarge': 48,
  '16xlarge': 64,
  '24xlarge': 96,
  '32xlarge': 128,
};

const FAMILY_SIZES = {
  t3: ['micro', 'small', 'medium', 'large', 'xlarge', '2xlarge'],
  t4g: ['micro', 'small', 'medium', 'large', 'xlarge', '2xlarge'],
  m5: ['large', 'xlarge', '2xlarge', '4xlarge', '8xlarge', '12xlarge', '16xlarge', '24xlarge'],
  m6g: ['large', 'xlarge', '2xlarge', '4xlarge', '8xlarge', '12xlarge', '16xlarge'],
  m6i: ['large', 'xlarge', '2xlarge', '4xlarge', '8xlarge', '12xlarge', '16xlarge', '24xlarge', '32xlarge'],
  m7g: ['large', 'xlarge', '2xlarge', '4xlarge', '8xlarge', '12xlarge', '16xlarge'],
  r5: ['large', 'xlarge', '2xlarge', '4xlarge', '8xlarge', '12xlarge', '16xlarge', '24xlarge'],
  r6g: ['large', 'xlarge', '2xlarge', '4xlarge', '8xlarge', '12xlarge', '16xlarge'],
  r6i: ['large', 'xlarge', '2xlarge', '4xlarge', '8xlarge', '12xlarge', '16xlarge', '24xlarge', '32xlarge'],
  r7g: ['large', 'xlarge', '2xlarge', '4xlarge', '8xlarge', '12xlarge', '16xlarge'],
};

const VCPU_TABLE = {};
for (const [family, sizes] of Object.entries(FAMILY_SIZES)) {
  for (const size of sizes) {
    VCPU_TABLE[`db.${family}.${size}`] = SIZE_VCPUS[size];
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
]);

const USAGE = `rds-pg14-audit v${VERSION}

Usage:
  rds-pg14-audit --rds-json <file|-> [--region <aws-region>] [--md | --json]
  rds-pg14-audit --repo <dir> [--region <aws-region>] [--md | --json]
  rds-pg14-audit <repo-dir> [--region <aws-region>] [--md | --json]

Options:
  --rds-json <file>   AWS CLI JSON from: aws rds describe-db-instances --output json
                      Use - to read from stdin.
  --repo <dir>        Scan Terraform (.tf), AWS CDK (.ts/.py) and CloudFormation
                      (.yml/.yaml/.json) files under a directory.
  --region <region>   Explicit AWS region. Supported: ${SUPPORTED_REGIONS.join(', ')}.
                      Default: us-east-1 (or detected from the input).
  --md                Write a Markdown report for finance and management.
  --json              Write machine-readable JSON.
  -h, --help          Show this help.
  -V, --version       Show version.

Exit codes:
  0  No PostgreSQL 11-14 Extended Support exposure found
  1  PostgreSQL 11-14 Extended Support exposure found
  2  Usage error, unsupported region or unreadable input

Pricing (USD per billable vCPU-hour):
  us-east-1, us-west-2 : $0.100 Years 1-2 | $0.200 Year 3
  eu-west-1            : $0.112 Years 1-2 | $0.224 Year 3
  eu-central-1         : $0.122 Years 1-2 | $0.244 Year 3

Multi-AZ doubles billable vCPUs. Read replicas are billed 1-for-1.
Reserved Instances and Savings Plans do not discount Extended Support.`;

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

function resolveRegion({ explicitRegion, detectedRegion, detectedSource }) {
  if (explicitRegion) return validateRegionValue(explicitRegion, '--region');
  if (detectedRegion) return validateRegionValue(detectedRegion, detectedSource || 'detected from input');
  const env = envRegion();
  if (env) return validateRegionValue(env, 'AWS_REGION/AWS_DEFAULT_REGION');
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
    notes = [],
  } = params;

  const rates = getPricing(region);
  const vcpus = lookupVcpu(instanceClass);
  let multiplier;
  if (billingMultiplier != null) multiplier = billingMultiplier;
  else multiplier = multiAz ? 2 : 1;

  let billingMode;
  if (multiplier === 3) billingMode = 'multi-az-cluster';
  else if (role === 'read-replica') billingMode = multiAz ? 'multi-az-read-replica' : 'single-az-read-replica';
  else billingMode = multiAz ? 'multi-az' : 'single-az';

  const billableVcpus = vcpus == null ? null : vcpus * multiplier;
  let cost;
  if (billableVcpus == null) {
    cost = {
      hourlyYear12: null,
      monthlyYear12: null,
      annualYear12: null,
      hourlyYear3: null,
      monthlyYear3: null,
      annualYear3: null,
      threeYearTotal: null,
    };
  } else {
    const hourlyYear12 = billableVcpus * rates.ratePerVcpuHourYear12;
    const annualYear12 = round2(hourlyYear12 * HOURS_PER_YEAR);
    const hourlyYear3 = billableVcpus * rates.ratePerVcpuHourYear3;
    const annualYear3 = round2(hourlyYear3 * HOURS_PER_YEAR);
    cost = {
      hourlyYear12: round4(hourlyYear12),
      monthlyYear12: round2(hourlyYear12 * HOURS_PER_MONTH),
      annualYear12,
      hourlyYear3: round4(hourlyYear3),
      monthlyYear3: round2(hourlyYear3 * HOURS_PER_MONTH),
      annualYear3,
      threeYearTotal: round2(annualYear12 * 2 + annualYear3),
    };
  }

  const calendar = CALENDAR[majorVersion] ? { ...CALENDAR[majorVersion] } : null;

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
    billableVcpus,
    region: rates.region,
    ratePerVcpuHourYear12: rates.ratePerVcpuHourYear12,
    ratePerVcpuHourYear3: rates.ratePerVcpuHourYear3,
    hourlyYear12: cost.hourlyYear12,
    monthlyYear12: cost.monthlyYear12,
    annualYear12: cost.annualYear12,
    hourlyYear3: cost.hourlyYear3,
    monthlyYear3: cost.monthlyYear3,
    annualYear3: cost.annualYear3,
    threeYearTotal: cost.threeYearTotal,
    calendar,
    notes: notes.filter(Boolean),
  };
}

function summarize(findings, stats) {
  const sum = (field) => round2(findings.reduce((acc, f) => acc + (typeof f[field] === 'number' ? f[field] : 0), 0));
  const hourlyYear12 = round4(findings.reduce((acc, f) => acc + (f.hourlyYear12 || 0), 0));
  const hourlyYear3 = round4(findings.reduce((acc, f) => acc + (f.hourlyYear3 || 0), 0));
  const billableVcpus = findings.reduce((acc, f) => acc + (f.billableVcpus || 0), 0);
  const exposed = findings.length;
  const supported = stats && typeof stats.supportedInstances === 'number' ? stats.supportedInstances : 0;
  return {
    exposureFound: exposed > 0,
    exposedInstances: exposed,
    scannedInstances: exposed + supported,
    supportedInstances: supported,
    unknownVcpuInstances: findings.filter((f) => f.vcpus == null).length,
    billableVcpus,
    hourlyYear12,
    monthlyYear12: sum('monthlyYear12'),
    annualYear12: sum('annualYear12'),
    hourlyYear3,
    monthlyYear3: sum('monthlyYear3'),
    annualYear3: sum('annualYear3'),
    threeYearTotal: sum('threeYearTotal'),
  };
}

function buildResult({ mode, source, findings, warnings, stats }) {
  const summary = summarize(findings, stats);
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
    };
  }

  return {
    tool: TOOL,
    version: VERSION,
    generatedAt: new Date().toISOString(),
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
    warnings,
  };
}

// ---------------------------------------------------------------------------
// AWS CLI JSON mode
// ---------------------------------------------------------------------------

function auditRdsJson(text, { label, explicitRegion }) {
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
    if (!isPostgresEngine(engine)) continue;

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
      warnings.push(
        `Instance ${id}: unknown or missing instance class${instanceClass ? ` "${instanceClass}"` : ''}; vCPU count unknown, excluded from totals.`
      );
    }

    const isReplica =
      row.ReadReplicaSourceDBInstanceIdentifier != null &&
      String(row.ReadReplicaSourceDBInstanceIdentifier).trim() !== '';
    const isListedReplica =
      row.DBInstanceIdentifier != null && replicaIds.has(String(row.DBInstanceIdentifier));
    const role = isReplica || isListedReplica ? 'read-replica' : 'primary';
    const multiAz = row.MultiAZ === true || String(row.MultiAZ).toLowerCase() === 'true';

    const detectedRegion = regionFromAvailabilityZone(row.AvailabilityZone);
    const region = resolveRegion({
      explicitRegion,
      detectedRegion,
      detectedSource: `AvailabilityZone "${row.AvailabilityZone}" on ${id}`,
    });

    const notes = [];
    if (String(row.EngineLifecycleSupport || '') === 'open-source-rds-extended-support-disabled') {
      notes.push(
        'RDS Extended Support enrollment is disabled; AWS will force a major version upgrade after the standard support end date instead of billing Extended Support.'
      );
    }
    if (String(row.DBInstanceStatus || '').toLowerCase() === 'stopped') {
      notes.push('DB instance status is stopped; costs assume it runs for the full exposure period.');
    }
    if (major < 11) {
      warnings.push(
        `Instance ${id}: PostgreSQL ${major} is older than the tracked PG 11-14 calendar; calendar dates are unavailable and Year 1-2 / Year 3 rates are shown for reference.`
      );
    }

    findings.push(
      createFinding({
        source: 'rds-json',
        id,
        file: label,
        line: null,
        engine: 'postgres',
        engineVersion,
        majorVersion: major,
        instanceClass,
        multiAz,
        role,
        region,
        notes,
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
  if (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value)) return { resolved: true, value };

  return { resolved: false };
}

function scanTerraformFile(relPath, rawText, { explicitRegion }) {
  const text = stripComments(rawText, 'hcl');
  const findings = [];
  const warnings = [];
  let supported = 0;

  const ctx = { vars: {}, locals: {} };

  const varRe = /\bvariable\s+"?([A-Za-z0-9_-]+)"?\s*\{/g;
  let match;
  while ((match = varRe.exec(text))) {
    const open = match.index + match[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) break;
    const attrs = parseHclAttrs(text.slice(open + 1, close));
    if (attrs.default != null) ctx.vars[match[1]] = attrs.default;
    varRe.lastIndex = close + 1;
  }

  const localsRe = /\blocals\s*\{/g;
  while ((match = localsRe.exec(text))) {
    const open = match.index + match[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) break;
    const attrs = parseHclAttrs(text.slice(open + 1, close));
    for (const [key, value] of Object.entries(attrs)) ctx.locals[key] = value;
    localsRe.lastIndex = close + 1;
  }

  const providers = [];
  const provRe = /\bprovider\s+"aws"\s*\{/g;
  while ((match = provRe.exec(text))) {
    const open = match.index + match[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) break;
    const attrs = parseHclAttrs(text.slice(open + 1, close));
    const aliasRes = resolveHcl(attrs.alias, ctx);
    const regionRes = resolveHcl(attrs.region, ctx);
    providers.push({
      alias: aliasRes.resolved ? String(aliasRes.value) : null,
      region: regionRes.resolved ? String(regionRes.value) : null,
    });
    provRe.lastIndex = close + 1;
  }

  const resRe = /\bresource\s+"?(aws_db_instance|aws_rds_cluster)"?\s+"?([A-Za-z0-9_-]+)"?\s*\{/g;
  while ((match = resRe.exec(text))) {
    const open = match.index + match[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) break;
    const type = match[1];
    const name = match[2];
    const body = text.slice(open + 1, close);
    const attrs = parseHclAttrs(body);
    const line = lineAt(text, match.index);
    resRe.lastIndex = close + 1;

    const countRes = resolveHcl(attrs.count, ctx);
    let copies = 1;
    if (countRes.resolved) {
      const n = Number(countRes.value);
      if (Number.isFinite(n) && n === 0) continue;
      if (Number.isFinite(n) && n > 1 && Number.isInteger(n)) copies = Math.min(n, 100);
    }

    const engineRes = resolveHcl(attrs.engine, ctx);
    if (!engineRes.resolved || !isPostgresEngine(engineRes.value)) continue;

    const versionRes = resolveHcl(attrs.engine_version, ctx);
    if (!versionRes.resolved) {
      warnings.push(`${relPath}:${line}: ${type}.${name} uses postgres but engine_version could not be resolved; skipped.`);
      continue;
    }
    const engineVersion = String(versionRes.value).trim();
    const major = parseMajorVersion(engineVersion);
    if (major == null) {
      warnings.push(`${relPath}:${line}: ${type}.${name} has unparseable engine_version "${engineVersion}"; skipped.`);
      continue;
    }
    if (major >= 15) {
      supported += copies;
      continue;
    }

    const isCluster = type === 'aws_rds_cluster';
    let id = `${type}.${name}`;
    const idRaw = isCluster ? (attrs.cluster_identifier != null ? attrs.cluster_identifier : attrs.identifier) : attrs.identifier;
    const idRes = resolveHcl(idRaw, ctx);
    if (idRes.resolved && idRes.value != null && String(idRes.value).trim() !== '') {
      id = String(idRes.value).trim();
    }

    const classRaw = isCluster
      ? attrs.db_cluster_instance_class != null
        ? attrs.db_cluster_instance_class
        : attrs.instance_class
      : attrs.instance_class;
    const classRes = resolveHcl(classRaw, ctx);
    const instanceClass =
      classRes.resolved && classRes.value != null ? String(classRes.value).trim() : null;
    if (lookupVcpu(instanceClass) == null) {
      warnings.push(
        `${relPath}:${line}: ${type}.${name} (${id}) has unknown or missing instance class${
          instanceClass ? ` "${instanceClass}"` : ''
        }; vCPU count unknown, excluded from totals.`
      );
    }

    const multiRes = resolveHcl(attrs.multi_az, ctx);
    let multiAz = false;
    if (multiRes.resolved) {
      multiAz = multiRes.value === true || String(multiRes.value).toLowerCase() === 'true';
    }
    if (isCluster) multiAz = true;

    let role = 'primary';
    if (!isCluster && attrs.replicate_source_db != null) role = 'read-replica';

    let providerRegion = null;
    if (attrs.provider != null) {
      const pRes = resolveHcl(attrs.provider, ctx);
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
    });

    const notes = [];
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
          notes: notes.slice(),
        })
      );
    }
  }

  return {
    findings,
    warnings,
    scannedPostgres: findings.length + supported,
    supported,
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

function scanCdkFile(relPath, rawText, { explicitRegion }) {
  const lang = relPath.toLowerCase().endsWith('.py') ? 'python' : 'ts';
  const text = stripComments(rawText, lang);
  const findings = [];
  const warnings = [];
  let supported = 0;
  const regionHint = detectCdkRegionHint(text);

  const versionAliases = new Map();
  const verAliasRe = /(?:const\s+|let\s+|var\s+)?([A-Za-z_$][\w$]*)\s*=\s*(?:[A-Za-z_$][\w$]*\.)?PostgresEngineVersion\.VER_(\d+)(?:_(\d+))?/g;
  let am;
  while ((am = verAliasRe.exec(text))) {
    versionAliases.set(am[1], {
      name: am[1],
      major: Number(am[2]),
      minor: am[3] != null ? Number(am[3]) : null,
      index: am.index,
      end: am.index + am[0].length,
    });
  }

  const engineAliases = new Map();
  const engineAliasRe = /(?:const\s+|let\s+|var\s+)?([A-Za-z_$][\w$]*)\s*=\s*(?:[A-Za-z_$][\w$]*\.)?DatabaseInstanceEngine\.postgres\s*\(/g;
  while ((am = engineAliasRe.exec(text))) {
    const open = am.index + am[0].length - 1;
    const close = findMatching(text, open);
    if (close === -1) continue;
    const inner = text.slice(open + 1, close);
    const vm = inner.match(/(?<![\w$])PostgresEngineVersion\.VER_(\d+)(?:_(\d+))?/);
    let info = null;
    let versionAliasName = null;
    if (vm) {
      const aliasInfo = {
        major: Number(vm[1]),
        minor: vm[2] != null ? Number(vm[2]) : null,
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
      ? /\bnew\s+(?:[A-Za-z_$][\w$]*\.)*(DatabaseInstance(?:ReadReplica|FromSnapshot)?)\s*\(/g
      : /\b(?:[A-Za-z_][\w]*\.)*(DatabaseInstance(?:ReadReplica|FromSnapshot)?)\s*\(/g;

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
    const vm = body.match(/(?<![\w$])PostgresEngineVersion\.VER_(\d+)(?:_(\d+))?/);
    if (vm) {
      versionInfo = { major: Number(vm[1]), minor: vm[2] != null ? Number(vm[2]) : null };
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
      /DatabaseInstanceEngine\.postgres\b|Engine\.postgres\b|engine\s*[:=]\s*['"]postgres(?:ql)?['"]/i.test(body);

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

    if (lookupVcpu(instanceClass) == null) {
      warnings.push(
        `${relPath}:${line}: CDK ${constructType} "${id}" has unknown or missing instance type${
          instanceClass ? ` "${instanceClass}"` : ''
        }; vCPU count unknown, excluded from totals.`
      );
    }

    const multiMatch = body.match(/multi_?az\s*[:=]\s*(true|false)\b/i);
    const multiAz = multiMatch ? multiMatch[1].toLowerCase() === 'true' : false;
    const role = constructType === 'DatabaseInstanceReadReplica' ? 'read-replica' : 'primary';
    const region = resolveRegion({
      explicitRegion,
      detectedRegion: regionHint,
      detectedSource: `CDK region hint in ${relPath}`,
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
        notes: [],
      })
    );
  }

  const standaloneRe = /(?<![\w$])PostgresEngineVersion\.VER_(\d+)(?:_(\d+))?/g;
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

    const major = Number(sm[1]);
    const minor = sm[2] != null ? Number(sm[2]) : null;
    const line = lineAt(rawText, index);
    if (major >= 15) {
      supported += 1;
      continue;
    }
    const region = resolveRegion({
      explicitRegion,
      detectedRegion: regionHint,
      detectedSource: `CDK region hint in ${relPath}`,
    });
    const versionLabel = minor != null ? `${major}.${minor}` : String(major);
    warnings.push(
      `${relPath}:${line}: PostgresEngineVersion.VER_${major}${minor != null ? `_${minor}` : ''} is outside a DatabaseInstance construct; instance class and Multi-AZ mode are unknown.`
    );
    findings.push(
      createFinding({
        source: 'cdk',
        id: `cdk-pg${major}-ref-line-${line}`,
        file: relPath,
        line,
        engine: 'postgres',
        engineVersion: versionLabel,
        majorVersion: major,
        instanceClass: null,
        multiAz: false,
        role: 'primary',
        region,
        notes: [
          'Version constant found outside a DatabaseInstance construct; instance class and Multi-AZ mode are unknown.',
        ],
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

function scanCloudFormationYaml(relPath, rawText, { explicitRegion }) {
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
    if (type !== 'AWS::RDS::DBInstance' && type !== 'AWS::RDS::DBCluster') continue;
    const isCluster = type === 'AWS::RDS::DBCluster';

    const engineVal = parseYamlScalar(props.Engine, parameters);
    if (!isPostgresEngine(engineVal)) continue;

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

    const classRaw = isCluster
      ? props.DBClusterInstanceClass != null
        ? props.DBClusterInstanceClass
        : props.DBInstanceClass
      : props.DBInstanceClass;
    const classVal = parseYamlScalar(classRaw, parameters);
    const instanceClass = classVal != null ? String(classVal).trim() : null;
    if (lookupVcpu(instanceClass) == null) {
      warnings.push(
        `${relPath}:${block.startLine}: CloudFormation resource ${block.id} has unknown or missing DBInstanceClass${
          instanceClass ? ` "${instanceClass}"` : ''
        }; vCPU count unknown, excluded from totals.`
      );
    }

    const multiVal = parseYamlScalar(props.MultiAZ, parameters);
    const multiAz = isCluster ? true : multiVal === true || String(multiVal).toLowerCase() === 'true';
    const role = !isCluster && props.SourceDBInstanceIdentifier != null ? 'read-replica' : 'primary';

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
    const region = resolveRegion({ explicitRegion });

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
        engine: 'postgres',
        engineVersion,
        majorVersion: major,
        instanceClass,
        multiAz,
        role,
        region,
        billingMultiplier: isCluster ? 3 : undefined,
        notes,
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

function scanCloudFormationJson(relPath, rawText, { explicitRegion }) {
  const empty = { findings: [], warnings: [], scannedPostgres: 0, supported: 0 };
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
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

  for (const [logicalId, resource] of Object.entries(parsed.Resources)) {
    if (!resource || typeof resource !== 'object') continue;
    const type = resource.Type;
    if (type !== 'AWS::RDS::DBInstance' && type !== 'AWS::RDS::DBCluster') continue;
    const isCluster = type === 'AWS::RDS::DBCluster';
    const props =
      resource.Properties && typeof resource.Properties === 'object' && !Array.isArray(resource.Properties)
        ? resource.Properties
        : {};

    const engineVal = resolveCfnJsonValue(props.Engine, parameters);
    if (!isPostgresEngine(engineVal)) continue;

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

    const classRaw = isCluster
      ? props.DBClusterInstanceClass != null
        ? props.DBClusterInstanceClass
        : props.DBInstanceClass
      : props.DBInstanceClass;
    const classVal = resolveCfnJsonValue(classRaw, parameters);
    const instanceClass = classVal != null ? String(classVal).trim() : null;
    if (lookupVcpu(instanceClass) == null) {
      warnings.push(
        `${relPath}:${line}: CloudFormation resource ${logicalId} has unknown or missing DBInstanceClass${
          instanceClass ? ` "${instanceClass}"` : ''
        }; vCPU count unknown, excluded from totals.`
      );
    }

    const multiVal = resolveCfnJsonValue(props.MultiAZ, parameters);
    const multiAz = isCluster ? true : multiVal === true || String(multiVal).toLowerCase() === 'true';
    const role = !isCluster && props.SourceDBInstanceIdentifier != null ? 'read-replica' : 'primary';

    const idRaw = isCluster
      ? props.DBClusterIdentifier != null
        ? props.DBClusterIdentifier
        : props.DBInstanceIdentifier
      : props.DBInstanceIdentifier != null
        ? props.DBInstanceIdentifier
        : props.DBClusterIdentifier;
    const idVal = resolveCfnJsonValue(idRaw, parameters);
    const id = idVal != null && String(idVal).trim() !== '' ? String(idVal).trim() : logicalId;
    const region = resolveRegion({ explicitRegion });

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
        engine: 'postgres',
        engineVersion,
        majorVersion: major,
        instanceClass,
        multiAz,
        role,
        region,
        billingMultiplier: isCluster ? 3 : undefined,
        notes,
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

function auditRepo(repoArg, { explicitRegion }) {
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

  for (const file of files) {
    let text;
    try {
      const st = fs.statSync(file.path);
      if (st.size > 5 * 1024 * 1024) {
        warnings.push(`Skipped ${path.relative(root, file.path)}: file is larger than 5 MB.`);
        continue;
      }
      text = fs.readFileSync(file.path, 'utf8');
    } catch (err) {
      warnings.push(`Could not read ${path.relative(root, file.path)}: ${err.message}`);
      continue;
    }
    byKind[file.kind] += 1;
    const rel = path.relative(root, file.path).split(path.sep).join('/');
    let result;
    try {
      if (file.kind === 'terraform') result = scanTerraformFile(rel, text, { explicitRegion });
      else if (file.kind === 'cdk') result = scanCdkFile(rel, text, { explicitRegion });
      else result = scanCloudFormationFile(rel, text, { explicitRegion });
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
  });
}

// ---------------------------------------------------------------------------
// Report renderers
// ---------------------------------------------------------------------------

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
    lines.push('CLEAN: no PostgreSQL 11-14 Extended Support surcharge exposure found.');
  } else {
    lines.push(
      `EXPOSURE FOUND: ${s.exposedInstances} PostgreSQL 11-14 instance(s) will incur RDS Extended Support charges if not upgraded.`
    );
    lines.push(`Billable vCPUs: ${fmtInt(s.billableVcpus)}`);
    lines.push(
      `Year 1-2: ${fmtUsd(s.monthlyYear12)}/mo | ${fmtUsd(s.annualYear12)}/yr`
    );
    lines.push(
      `Year 3:   ${fmtUsd(s.monthlyYear3)}/mo | ${fmtUsd(s.annualYear3)}/yr (2x rate)`
    );
    lines.push(
      `3-year total: ${fmtUsd(s.threeYearTotal)} (24 months Year 1-2 + 12 months Year 3)`
    );
    if (s.unknownVcpuInstances > 0) {
      lines.push(`Instances with unknown vCPU excluded from totals: ${s.unknownVcpuInstances}`);
    }
    lines.push('');
    lines.push('Exposure detail:');
    for (const f of result.instances) {
      const location = f.file ? `${f.file}${f.line != null ? `:${f.line}` : ''}` : '';
      const classLabel = f.instanceClass || 'unknown class';
      const vcpuLabel =
        f.billableVcpus == null ? 'vCPU unknown' : `${fmtInt(f.billableVcpus)} billable vCPU`;
      lines.push(
        `  - [${f.source}] ${f.id} | PostgreSQL ${f.engineVersion} | ${classLabel} | ${billingLabel(f)} | ${vcpuLabel} | ${f.region}`
      );
      if (f.billableVcpus != null) {
        lines.push(
          `    Monthly: ${fmtUsd(f.monthlyYear12)} Y1-2, ${fmtUsd(f.monthlyYear3)} Y3 | Annual: ${fmtUsd(f.annualYear12)} Y1-2, ${fmtUsd(f.annualYear3)} Y3 | 3-year: ${fmtUsd(f.threeYearTotal)}`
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
  if (s.exposureFound) lines.push('', 'Exit Kit for this surcharge (agent SKILL.md + upgrade runbook, EUR 59 solo / EUR 99 team): https://ackly.app/rds/'); // fix-kit-footer

  return `${lines.join('\n')}\n`;
}

function renderMarkdown(result) {
  const lines = [];
  const s = result.summary;
  const reportDate = String(result.generatedAt || '').slice(0, 10);
  const fmtUsdOrNa = (n) => (typeof n === 'number' ? fmtUsd(n) : 'n/a');

  lines.push('# AWS RDS PostgreSQL Extended Support Surcharge Exposure');
  lines.push('');
  lines.push(`Report date: ${reportDate}`);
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
    lines.push(
      `Exposure found: ${s.exposedInstances} PostgreSQL 11-14 instance(s) in ${result.regions.join(', ')}. If left unupgraded, these instances will incur RDS Extended Support surcharges.`
    );
  } else {
    lines.push(
      `No exposure found. Scanned ${s.scannedInstances} PostgreSQL instance(s); ${s.supportedInstances} are on PostgreSQL 15 or newer and none are on PostgreSQL 11-14.`
    );
  }
  lines.push('');

  if (s.exposureFound) {
    lines.push('| Metric | Year 1-2 rate | Year 3 rate (2x) |');
    lines.push('| --- | ---: | ---: |');
    lines.push(`| Exposed instances | ${s.exposedInstances} | ${s.exposedInstances} |`);
    lines.push(`| Billable vCPUs | ${fmtInt(s.billableVcpus)} | ${fmtInt(s.billableVcpus)} |`);
    lines.push(`| Monthly surcharge | ${fmtUsd(s.monthlyYear12)} | ${fmtUsd(s.monthlyYear3)} |`);
    lines.push(`| Annual surcharge | ${fmtUsd(s.annualYear12)} | ${fmtUsd(s.annualYear3)} |`);
    lines.push('');
    lines.push(
      `**Estimated 3-year Extended Support surcharge: ${fmtUsd(s.threeYearTotal)}** (24 months at the Year 1-2 rate plus 12 months at the Year 3 rate).`
    );
    lines.push('');
    lines.push(
      'Rates are in USD per billable vCPU-hour. Reserved Instance and Savings Plan discounts do not apply to RDS Extended Support.'
    );
    lines.push('');
    lines.push('## Exposure detail');
    lines.push('');
    lines.push(
      '| Instance | Source | Version | Instance class | Billing | Region | Billable vCPUs | Monthly Y1-2 | Monthly Y3 | Annual Y1-2 | Annual Y3 | 3-year total |'
    );
    lines.push('| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
    for (const f of result.instances) {
      const location = f.file ? `${f.file}${f.line != null ? `:${f.line}` : ''}` : '';
      const src = location ? `${f.source} (${location})` : f.source;
      lines.push(
        `| ${mdCell(f.id)} | ${mdCell(src)} | PostgreSQL ${mdCell(f.engineVersion)} | ${mdCell(
          f.instanceClass || 'unknown'
        )} | ${mdCell(billingLabel(f))} | ${mdCell(f.region)} | ${
          f.billableVcpus == null ? 'unknown' : fmtInt(f.billableVcpus)
        } | ${fmtUsdOrNa(f.monthlyYear12)} | ${fmtUsdOrNa(f.monthlyYear3)} | ${fmtUsdOrNa(
          f.annualYear12
        )} | ${fmtUsdOrNa(f.annualYear3)} | ${fmtUsdOrNa(f.threeYearTotal)} |`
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
  for (const region of SUPPORTED_REGIONS) {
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
  lines.push('| Single-AZ primary | 1x instance vCPU count |');
  lines.push('| Multi-AZ primary | 2x instance vCPU count (primary plus standby) |');
  lines.push('| Read replica | 1x instance vCPU count per replica |');
  lines.push('| Multi-AZ read replica | 2x instance vCPU count (replica plus standby) |');
  lines.push('| Multi-AZ DB cluster | 3x instance vCPU count (writer plus two standbys) |');
  lines.push('| Hours | 730 per month, 8,760 per year |');
  lines.push('| 3-year total | 24 months at Year 1-2 rate plus 12 months at Year 3 rate |');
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
    '5. Do not budget Reserved Instances or Savings Plans as an offset; they do not discount Extended Support charges.'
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
      result = auditRdsJson(text, { label, explicitRegion: opts.region });
    } else {
      result = auditRepo(opts.repo, { explicitRegion: opts.region });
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
  return result.summary.exposureFound ? 1 : 0;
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
