#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const cli = require('./cli.js');

const CLI = path.join(__dirname, 'cli.js');
const tests = [];
const tmpDirs = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rds-pg14-audit-test-'));
  tmpDirs.push(dir);
  return dir;
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

function runCli(args, options = {}) {
  const env = { ...process.env };
  delete env.AWS_REGION;
  delete env.AWS_DEFAULT_REGION;
  if (options.env) Object.assign(env, options.env);
  const res = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    input: options.input,
    env,
    cwd: __dirname,
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    signal: res.signal,
  };
}

function runCliJson(args, options) {
  const res = runCli([...args, '--json'], options);
  let json = null;
  try {
    json = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`Expected JSON output, got: ${res.stdout.slice(0, 400)}\nstderr: ${res.stderr}`);
  }
  return { ...res, json };
}

function writeJson(dir, name, value) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
  return file;
}

const sampleRdsJson = {
  DBInstances: [
    {
      DBInstanceIdentifier: 'prod-primary',
      DBInstanceClass: 'db.r6g.xlarge',
      Engine: 'postgres',
      EngineVersion: '14.10',
      AvailabilityZone: 'us-east-1a',
      MultiAZ: true,
      ReadReplicaDBInstanceIdentifiers: ['prod-replica'],
      DBInstanceStatus: 'available',
    },
    {
      DBInstanceIdentifier: 'prod-replica',
      DBInstanceClass: 'db.r6g.large',
      Engine: 'postgres',
      EngineVersion: '14.10',
      AvailabilityZone: 'us-east-1b',
      MultiAZ: false,
      DBInstanceStatus: 'available',
    },
    {
      DBInstanceIdentifier: 'modern-db',
      DBInstanceClass: 'db.t3.medium',
      Engine: 'postgres',
      EngineVersion: '16.4',
      AvailabilityZone: 'us-east-1a',
      MultiAZ: false,
      DBInstanceStatus: 'available',
    },
  ],
};

test('package.json exposes the CLI bin and has zero npm dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  assert.equal(pkg.bin['rds-pg14-audit'], './cli.js');
  assert.equal(pkg.scripts.test, 'node test.js');
  assert.deepEqual(pkg.dependencies || {}, {});
  assert.equal(pkg.devDependencies, undefined);
  const firstLine = fs.readFileSync(CLI, 'utf8').split('\n')[0];
  assert.equal(firstLine, '#!/usr/bin/env node');
});

test('vCPU lookup table covers db.t3/t4g/m5/m6g/m6i/m7g/r5/r6g/r6i/r7g', () => {
  assert.equal(cli.lookupVcpu('db.t3.micro'), 2);
  assert.equal(cli.lookupVcpu('db.t3.small'), 2);
  assert.equal(cli.lookupVcpu('db.t3.medium'), 2);
  assert.equal(cli.lookupVcpu('db.t3.large'), 2);
  assert.equal(cli.lookupVcpu('db.t3.xlarge'), 4);
  assert.equal(cli.lookupVcpu('db.t3.2xlarge'), 8);
  assert.equal(cli.lookupVcpu('db.t4g.micro'), 2);
  assert.equal(cli.lookupVcpu('db.t4g.2xlarge'), 8);

  const expected = {
    db_m5: { large: 2, xlarge: 4, '2xlarge': 8, '4xlarge': 16, '8xlarge': 32, '12xlarge': 48, '16xlarge': 64 },
    db_m6g: { large: 2, xlarge: 4, '2xlarge': 8, '4xlarge': 16, '8xlarge': 32, '12xlarge': 48, '16xlarge': 64 },
    db_m6i: { large: 2, xlarge: 4, '2xlarge': 8, '4xlarge': 16, '8xlarge': 32, '12xlarge': 48, '16xlarge': 64 },
    db_m7g: { large: 2, xlarge: 4, '2xlarge': 8, '4xlarge': 16, '8xlarge': 32, '12xlarge': 48, '16xlarge': 64 },
    db_r5: { large: 2, xlarge: 4, '2xlarge': 8, '4xlarge': 16, '8xlarge': 32, '12xlarge': 48, '16xlarge': 64 },
    db_r6g: { large: 2, xlarge: 4, '2xlarge': 8, '4xlarge': 16, '8xlarge': 32, '12xlarge': 48, '16xlarge': 64 },
    db_r6i: { large: 2, xlarge: 4, '2xlarge': 8, '4xlarge': 16, '8xlarge': 32, '12xlarge': 48, '16xlarge': 64 },
    db_r7g: { large: 2, xlarge: 4, '2xlarge': 8, '4xlarge': 16, '8xlarge': 32, '12xlarge': 48, '16xlarge': 64 },
  };
  for (const [familyKey, sizes] of Object.entries(expected)) {
    const family = familyKey.replace('db_', '').replace('db', '');
    for (const [size, vcpus] of Object.entries(sizes)) {
      assert.equal(cli.lookupVcpu(`db.${family}.${size}`), vcpus, `db.${family}.${size}`);
    }
  }
  assert.equal(cli.lookupVcpu('db.r5.24xlarge'), 96);
  assert.equal(cli.lookupVcpu('db.m6i.24xlarge'), 96);
  assert.equal(cli.lookupVcpu('r6g.xlarge'), 4);
  assert.equal(cli.lookupVcpu('db.unknown.large'), null);
  assert.equal(cli.lookupVcpu(null), null);
});

test('pricing table has exact regional rates and Year 3 is 2x Year 1-2 within AWS rounding', () => {
  assert.equal(cli.PRICING['us-east-1'].ratePerVcpuHourYear12, 0.1);
  assert.equal(cli.PRICING['us-east-1'].ratePerVcpuHourYear3, 0.2);
  assert.equal(cli.PRICING['us-west-2'].ratePerVcpuHourYear12, 0.1);
  assert.equal(cli.PRICING['us-west-2'].ratePerVcpuHourYear3, 0.2);
  assert.equal(cli.PRICING['eu-west-1'].ratePerVcpuHourYear12, 0.112);
  assert.equal(cli.PRICING['eu-west-1'].ratePerVcpuHourYear3, 0.224);
  assert.equal(cli.PRICING['eu-central-1'].ratePerVcpuHourYear12, 0.122);
  assert.equal(cli.PRICING['eu-central-1'].ratePerVcpuHourYear3, 0.244);
  assert.deepEqual(ratesOf(cli.PRICING['sa-west-1']), [0.11, 0.22, 0.0935, 0.187]);
  assert.deepEqual(ratesOf(cli.PRICING['eu-central-1-ist-1']), [0.128, 0.256, null, null]);
  assert.deepEqual(ratesOf(cli.PRICING['ap-southeast-1-han-1']), [0.12, 0.24, null, null]);
  assert.deepEqual(ratesOf(cli.PRICING['us-west-2-lax-1']), [0.12, 0.24, 0.102, 0.204]);
  for (const entry of Object.values(cli.PRICING)) {
    assert.ok(Math.abs(entry.ratePerVcpuHourYear3 - entry.ratePerVcpuHourYear12 * 2) < 0.0011, entry.label);
    if (entry.ratePerAcuHourYear12 == null) {
      assert.equal(entry.ratePerAcuHourYear3, null, entry.label);
    } else {
      assert.ok(Math.abs(entry.ratePerAcuHourYear3 - entry.ratePerAcuHourYear12 * 2) < 0.0011, entry.label);
    }
  }
});

test('AWS JSON: Multi-AZ primary plus read replica are billed and summed correctly', () => {
  const dir = tmpDir();
  const file = writeJson(dir, 'rds.json', sampleRdsJson);
  const res = runCliJson(['--rds-json', file, '--region', 'us-east-1', '--as-of', '2027-01-01']);
  assert.equal(res.status, 1, res.stderr);
  const { json } = res;
  assert.equal(json.summary.exposureFound, true);
  assert.equal(json.summary.exposedInstances, 2);
  assert.equal(json.summary.pricedInstances, 2);
  assert.equal(json.summary.unpricedInstances, 0);
  assert.equal(json.summary.asOf, '2027-01-01');
  assert.equal(json.summary.supportedInstances, 1);
  assert.equal(json.summary.scannedInstances, 3);
  assert.equal(json.summary.billableVcpus, 10);
  assert.equal(json.summary.monthlyYear12, 730);
  assert.equal(json.summary.annualYear12, 8760);
  assert.equal(json.summary.monthlyYear3, 1460);
  assert.equal(json.summary.annualYear3, 17520);
  assert.equal(json.summary.remainingTotal, 35040);
  assert.equal(json.summary.threeYearTotal, undefined);
  assert.equal(json.asOf, '2027-01-01');
  assert.equal(json.instances.length, 2);

  const primary = json.instances.find((i) => i.id === 'prod-primary');
  const replica = json.instances.find((i) => i.id === 'prod-replica');
  assert.ok(primary);
  assert.ok(replica);

  assert.equal(primary.role, 'primary');
  assert.equal(primary.multiAz, true);
  assert.equal(primary.vcpus, 4);
  assert.equal(primary.billingMultiplier, 2);
  assert.equal(primary.billableVcpus, 8);
  assert.equal(primary.hourlyYear12, 0.8);
  assert.equal(primary.monthlyYear12, 584);
  assert.equal(primary.annualYear12, 7008);
  assert.equal(primary.monthlyYear3, 1168);
  assert.equal(primary.annualYear3, 14016);
  assert.equal(primary.remainingTotal, 28032);
  assert.equal(primary.chargesStart, '2027-03-01');
  assert.equal(primary.chargesEnd, '2030-02-28');
  assert.equal(primary.monthsYear12, 24);
  assert.equal(primary.monthsYear3, 12);
  assert.equal(primary.annualYear3, primary.annualYear12 * 2);
  assert.equal(primary.calendar.extendedSupportStarts, '2027-03-01');
  assert.equal(primary.calendar.year3Starts, '2029-03-01');
  assert.equal(primary.calendar.extendedSupportEnds, '2030-02-28');

  // Read replica was only listed in the primary's ReadReplicaDBInstanceIdentifiers.
  assert.equal(replica.role, 'read-replica');
  assert.equal(replica.multiAz, false);
  assert.equal(replica.vcpus, 2);
  assert.equal(replica.billingMultiplier, 1);
  assert.equal(replica.billableVcpus, 2);
  assert.equal(replica.monthlyYear12, 146);
  assert.equal(replica.annualYear12, 1752);
  assert.equal(replica.monthlyYear3, 292);
  assert.equal(replica.annualYear3, 3504);
  assert.equal(replica.remainingTotal, 7008);
  assert.equal(replica.monthsYear12, 24);
  assert.equal(replica.monthsYear3, 12);

  assert.equal(primary.ratePerVcpuHourYear12, 0.1);
  assert.equal(primary.ratePerVcpuHourYear3, 0.2);
});

test('AWS JSON: regional rates for US West, Ireland and Frankfurt match AWS pricing', () => {
  const dir = tmpDir();
  const fixture = {
    DBInstances: [
      {
        DBInstanceIdentifier: 'orders-db',
        DBInstanceClass: 'db.r6g.xlarge',
        Engine: 'postgres',
        EngineVersion: '14.9',
        AvailabilityZone: 'us-east-1a',
        MultiAZ: false,
      },
    ],
  };
  const file = writeJson(dir, 'rds.json', fixture);
  const cases = [
    {
      region: 'us-west-2',
      rate12: 0.1,
      rate3: 0.2,
      monthly12: 292,
      annual12: 3504,
      monthly3: 584,
      annual3: 7008,
      threeYear: 14016,
    },
    {
      region: 'eu-west-1',
      rate12: 0.112,
      rate3: 0.224,
      monthly12: 327.04,
      annual12: 3924.48,
      monthly3: 654.08,
      annual3: 7848.96,
      threeYear: 15697.92,
    },
    {
      region: 'eu-central-1',
      rate12: 0.122,
      rate3: 0.244,
      monthly12: 356.24,
      annual12: 4274.88,
      monthly3: 712.48,
      annual3: 8549.76,
      threeYear: 17099.52,
    },
  ];

  for (const c of cases) {
    const res = runCliJson(['--rds-json', file, '--region', c.region, '--as-of', '2027-01-01']);
    assert.equal(res.status, 1, res.stderr);
    const { json } = res;
    assert.equal(json.region, c.region);
    assert.equal(json.pricing.region, c.region);
    assert.equal(json.pricing.ratePerVcpuHourYear12, c.rate12);
    assert.equal(json.pricing.ratePerVcpuHourYear3, c.rate3);
    const inst = json.instances[0];
    assert.equal(inst.region, c.region);
    assert.equal(inst.vcpus, 4);
    assert.equal(inst.billableVcpus, 4);
    assert.equal(inst.ratePerVcpuHourYear12, c.rate12);
    assert.equal(inst.ratePerVcpuHourYear3, c.rate3);
    assert.equal(inst.monthlyYear12, c.monthly12);
    assert.equal(inst.annualYear12, c.annual12);
    assert.equal(inst.monthlyYear3, c.monthly3);
    assert.equal(inst.annualYear3, c.annual3);
    assert.equal(inst.remainingTotal, c.threeYear);
    assert.equal(json.summary.monthlyYear12, c.monthly12);
    assert.equal(json.summary.annualYear12, c.annual12);
    assert.equal(json.summary.annualYear3, c.annual3);
    assert.equal(json.summary.remainingTotal, c.threeYear);
  }
});

test('AWS JSON: region is inferred from AvailabilityZone when --region is omitted', () => {
  const dir = tmpDir();
  const file = writeJson(dir, 'rds.json', {
    DBInstances: [
      {
        DBInstanceIdentifier: 'inferred-db',
        DBInstanceClass: 'db.t3.small',
        Engine: 'postgres',
        EngineVersion: '14.10',
        AvailabilityZone: 'eu-central-1b',
        MultiAZ: false,
      },
    ],
  });
  const res = runCliJson(['--rds-json', file]);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.region, 'eu-central-1');
  assert.equal(res.json.instances[0].monthlyYear12, 178.12);
  assert.equal(res.json.instances[0].annualYear12, 2137.44);
  assert.equal(res.json.instances[0].annualYear3, 4274.88);
});

test('AWS JSON: clean PG16 and PG17 input exits 0 with zero exposure', () => {
  const dir = tmpDir();
  const file = writeJson(dir, 'clean.json', {
    DBInstances: [
      {
        DBInstanceIdentifier: 'pg16-db',
        DBInstanceClass: 'db.r6g.large',
        Engine: 'postgres',
        EngineVersion: '16.4',
        AvailabilityZone: 'us-east-1a',
        MultiAZ: true,
      },
      {
        DBInstanceIdentifier: 'pg17-db',
        DBInstanceClass: 'db.m6g.xlarge',
        Engine: 'postgres',
        EngineVersion: '17.1',
        AvailabilityZone: 'us-east-1b',
        MultiAZ: false,
      },
      {
        DBInstanceIdentifier: 'mysql-db',
        DBInstanceClass: 'db.m5.large',
        Engine: 'mysql',
        EngineVersion: '8.0.35',
      },
    ],
  });
  const res = runCliJson(['--rds-json', file, '--region', 'us-east-1']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.json.summary.exposureFound, false);
  assert.equal(res.json.summary.exposedInstances, 0);
  assert.equal(res.json.summary.supportedInstances, 2);
  assert.equal(res.json.summary.scannedInstances, 2);
  assert.equal(res.json.summary.pricedInstances, 0);
  assert.equal(res.json.summary.remainingTotal, null);
  assert.deepEqual(res.json.instances, []);

  const text = runCli(['--rds-json', file, '--region', 'us-east-1']);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /CLEAN: no PostgreSQL 11-14/);
});

test('AWS JSON: PG12 and PG13 are flagged and raw array JSON is accepted', () => {
  const dir = tmpDir();
  const file = writeJson(dir, 'legacy-array.json', [
    {
      DBInstanceIdentifier: 'pg12-db',
      DBInstanceClass: 'db.t3.micro',
      Engine: 'postgres',
      EngineVersion: '12.22',
      AvailabilityZone: 'us-east-1a',
      MultiAZ: false,
    },
    {
      DBInstanceIdentifier: 'pg13-db',
      DBInstanceClass: 'db.r6g.large',
      Engine: 'postgres',
      EngineVersion: '13.18',
      AvailabilityZone: 'us-east-1a',
      MultiAZ: false,
    },
  ]);
  const res = runCliJson(['--rds-json', file, '--region', 'us-east-1', '--as-of', '2027-01-01']);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.summary.exposedInstances, 2);
  assert.equal(res.json.summary.billableVcpus, 4);
  assert.equal(res.json.summary.monthlyYear12, 292);
  assert.equal(res.json.summary.annualYear12, 3504);
  const pg12 = res.json.instances.find((i) => i.majorVersion === 12);
  const pg13 = res.json.instances.find((i) => i.majorVersion === 13);
  assert.ok(pg12);
  assert.ok(pg13);
  assert.equal(pg12.calendar.extendedSupportStarts, '2025-03-01');
  assert.equal(pg12.calendar.year3Starts, '2027-03-01');
  assert.equal(pg12.calendar.extendedSupportEnds, '2028-02-29');
  assert.equal(pg13.calendar.extendedSupportStarts, '2026-03-01');
  assert.equal(pg13.calendar.year3Starts, '2028-03-01');
  assert.equal(pg13.calendar.extendedSupportEnds, '2029-02-28');
  assert.equal(pg12.monthlyYear12, 146);
  assert.equal(pg13.monthlyYear12, 146);
});

test('AWS JSON: unknown instance class still flags exposure with a warning', () => {
  const dir = tmpDir();
  const file = writeJson(dir, 'unknown-class.json', {
    DBInstances: [
      {
        DBInstanceIdentifier: 'mystery-db',
        DBInstanceClass: 'db.z9.super',
        Engine: 'postgres',
        EngineVersion: '14.10',
        AvailabilityZone: 'us-east-1a',
        MultiAZ: false,
      },
    ],
  });
  const res = runCliJson(['--rds-json', file, '--region', 'us-east-1']);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.summary.exposureFound, true);
  assert.equal(res.json.summary.exposedInstances, 1);
  assert.equal(res.json.summary.unknownVcpuInstances, 1);
  assert.equal(res.json.summary.billableVcpus, 0);
  assert.equal(res.json.instances[0].vcpus, null);
  assert.equal(res.json.instances[0].billableVcpus, null);
  assert.equal(res.json.instances[0].monthlyYear12, null);
  assert.ok(res.json.warnings.some((w) => /unknown or missing instance class/i.test(w)));
});

test('stdin input works with --rds-json -', () => {
  const res = runCliJson(['--rds-json', '-', '--region', 'us-east-1', '--as-of', '2027-01-01'], {
    input: JSON.stringify(sampleRdsJson),
  });
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.source.target, '<stdin>');
  assert.equal(res.json.summary.exposedInstances, 2);
  assert.equal(res.json.summary.remainingTotal, 35040);
});

test('--md produces a CFO-ready Markdown report without em dashes', () => {
  const dir = tmpDir();
  const file = writeJson(dir, 'rds.json', {
    DBInstances: [
      {
        DBInstanceIdentifier: 'orders-prod',
        DBInstanceClass: 'db.r6g.xlarge',
        Engine: 'postgres',
        EngineVersion: '14.10',
        AvailabilityZone: 'eu-west-1a',
        MultiAZ: false,
      },
    ],
  });
  const res = runCli(['--rds-json', file, '--region', 'eu-west-1', '--as-of', '2027-01-01', '--md']);
  assert.equal(res.status, 1, res.stderr);
  const md = res.stdout;
  assert.ok(md.startsWith('# AWS RDS PostgreSQL Extended Support Surcharge Exposure\n'));
  assert.match(md, /## Executive summary/);
  assert.match(md, /## Exposure detail/);
  assert.match(md, /## Pricing basis/);
  assert.match(md, /## Extended Support calendar/);
  assert.match(md, /## Recommended actions/);
  assert.match(md, /orders-prod/);
  assert.match(md, /eu-west-1/);
  assert.match(md, /\$3,924\.48/);
  assert.match(md, /\$7,848\.96/);
  assert.match(md, /\$15,697\.92/);
  assert.match(md, /Still to pay until Extended Support ends \(counted from 2027-01-01\)/);
  assert.doesNotMatch(md, /3-year/);
  assert.match(md, /1 Mar 2027/);
  assert.match(md, /1 Mar 2029/);
  assert.ok(!/[\u2013\u2014]/.test(md), 'Markdown report must not contain en or em dashes');
  assert.ok(md.endsWith('\n'));
});

test('--md clean report exits 0 and states no exposure', () => {
  const dir = tmpDir();
  const file = writeJson(dir, 'clean.json', {
    DBInstances: [
      {
        DBInstanceIdentifier: 'pg17-db',
        DBInstanceClass: 'db.r6g.large',
        Engine: 'postgres',
        EngineVersion: '17.1',
        AvailabilityZone: 'us-east-1a',
        MultiAZ: true,
      },
    ],
  });
  const res = runCli(['--rds-json', file, '--region', 'us-east-1', '--md']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /No exposure found\./);
  assert.match(res.stdout, /Scanned 1 PostgreSQL instance\(s\)/);
});

test('default terminal output shows summary and per-instance figures', () => {
  const dir = tmpDir();
  const file = writeJson(dir, 'rds.json', sampleRdsJson);
  const res = runCli(['--rds-json', file, '--region', 'us-east-1', '--as-of', '2027-01-01']);
  assert.equal(res.status, 1, res.stderr);
  assert.match(res.stdout, /EXPOSURE FOUND: 2 PostgreSQL 11-14 instance/);
  assert.match(res.stdout, /Year 1-2: \$730\.00\/mo \| \$8,760\.00\/yr/);
  assert.match(res.stdout, /Year 3:\s+\$1,460\.00\/mo \| \$17,520\.00\/yr/);
  assert.match(res.stdout, /Still to pay until Extended Support ends \(counted from 2027-01-01\): \$35,040\.00/);
  assert.doesNotMatch(res.stdout, /3-year/);
  assert.match(res.stdout, /prod-primary/);
  assert.match(res.stdout, /Primary, Multi-AZ \(x2\)/);
  assert.match(res.stdout, /Read replica \(x1\)/);
});

test('Terraform scan handles provider region, variables, locals, Multi-AZ and read replica', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'infra/main.tf': `
provider "aws" {
  region = var.aws_region
}

variable "aws_region" {
  default = "eu-west-1"
}

variable "pg_version" {
  default = "14.10"
}

variable "ha" {
  default = true
}

locals {
  primary_class = "db.r6g.2xlarge"
}

# Primary PostgreSQL 14 instance
resource "aws_db_instance" "primary" {
  identifier     = "orders-prod"
  engine         = "postgres"
  engine_version = var.pg_version
  instance_class = local.primary_class
  multi_az       = var.ha
}

resource "aws_db_instance" "replica" {
  identifier          = "orders-prod-replica"
  engine              = "postgres"
  engine_version      = var.pg_version
  instance_class      = "db.r6g.xlarge"
  replicate_source_db = aws_db_instance.primary.identifier
}

resource "aws_db_instance" "clean_pg16" {
  identifier     = "orders-pg16"
  engine         = "postgres"
  engine_version = "16.4"
  instance_class = "db.t3.medium"
}
`,
  });
  const res = runCliJson(['--repo', dir, '--as-of', '2027-01-01']);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.summary.exposedInstances, 2);
  assert.equal(res.json.summary.supportedInstances, 1);
  assert.equal(res.json.summary.scannedInstances, 3);
  assert.equal(res.json.summary.billableVcpus, 20);
  assert.equal(res.json.summary.monthlyYear12, 1635.2);
  assert.equal(res.json.summary.annualYear12, 19622.4);
  assert.equal(res.json.summary.annualYear3, 39244.8);
  assert.equal(res.json.summary.remainingTotal, 78489.6);
  assert.deepEqual(res.json.regions, ['eu-west-1']);
  assert.equal(res.json.source.filesScanned.byKind.terraform, 1);

  const primary = res.json.instances.find((i) => i.id === 'orders-prod');
  const replica = res.json.instances.find((i) => i.id === 'orders-prod-replica');
  assert.ok(primary);
  assert.ok(replica);
  assert.equal(primary.source, 'terraform');
  assert.equal(primary.file, 'infra/main.tf');
  assert.equal(primary.line, 23);
  assert.equal(primary.vcpus, 8);
  assert.equal(primary.multiAz, true);
  assert.equal(primary.billableVcpus, 16);
  assert.equal(primary.role, 'primary');
  assert.equal(primary.monthlyYear12, 1308.16);
  assert.equal(primary.annualYear12, 15697.92);
  assert.equal(primary.annualYear3, 31395.84);
  assert.equal(primary.remainingTotal, 62791.68);

  assert.equal(replica.role, 'read-replica');
  assert.equal(replica.multiAz, false);
  assert.equal(replica.vcpus, 4);
  assert.equal(replica.billableVcpus, 4);
  assert.equal(replica.monthlyYear12, 327.04);
  assert.equal(replica.annualYear12, 3924.48);
  assert.equal(replica.annualYear3, 7848.96);
  assert.equal(replica.remainingTotal, 15697.92);
});

test('Terraform scan: clean PG16 and PG17 repo exits 0', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'db.tf': `
resource "aws_db_instance" "pg16" {
  engine         = "postgres"
  engine_version = "16.4"
  instance_class = "db.r6g.large"
}

resource "aws_db_instance" "pg17" {
  engine         = "postgres"
  engine_version = "17.1"
  instance_class = "db.m6g.xlarge"
  multi_az       = true
}
`,
  });
  const res = runCliJson(['--repo', dir, '--region', 'us-east-1']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.json.summary.exposureFound, false);
  assert.equal(res.json.summary.exposedInstances, 0);
  assert.equal(res.json.summary.supportedInstances, 2);
  assert.equal(res.json.summary.scannedInstances, 2);
  assert.deepEqual(res.json.instances, []);
});

test('CDK TypeScript scan detects VER_14 and VER_14_10 with instance types and Multi-AZ', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'lib/db-stack.ts': `
import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';

export class DbStack extends cdk.Stack {
  constructor(scope: cdk.App, id: string) {
    super(scope, id);

    const primary = new rds.DatabaseInstance(this, 'OrdersDb', {
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.VER_14,
      }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.XLARGE2),
      multiAz: true,
    });

    new rds.DatabaseInstanceReadReplica(this, 'OrdersReplica', {
      sourceDatabaseInstance: primary,
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.VER_14_10,
      }),
      instanceType: new ec2.InstanceType('db.r6g.large'),
      multiAz: false,
    });
  }
}
`,
  });
  const res = runCliJson(['--repo', dir, '--region', 'us-east-1', '--as-of', '2027-01-01']);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.summary.exposedInstances, 2);
  assert.equal(res.json.summary.billableVcpus, 18);
  assert.equal(res.json.summary.monthlyYear12, 1314);
  assert.equal(res.json.summary.annualYear12, 15768);
  assert.equal(res.json.summary.annualYear3, 31536);
  assert.equal(res.json.summary.remainingTotal, 63072);

  const primary = res.json.instances.find((i) => i.id === 'OrdersDb');
  const replica = res.json.instances.find((i) => i.id === 'OrdersReplica');
  assert.ok(primary);
  assert.ok(replica);
  assert.equal(primary.source, 'cdk');
  assert.equal(primary.file, 'lib/db-stack.ts');
  assert.equal(primary.majorVersion, 14);
  assert.equal(primary.engineVersion, '14');
  assert.equal(primary.instanceClass, 'db.r6g.2xlarge');
  assert.equal(primary.vcpus, 8);
  assert.equal(primary.multiAz, true);
  assert.equal(primary.billableVcpus, 16);
  assert.equal(primary.role, 'primary');

  assert.equal(replica.role, 'read-replica');
  assert.equal(replica.engineVersion, '14.10');
  assert.equal(replica.instanceClass, 'db.r6g.large');
  assert.equal(replica.vcpus, 2);
  assert.equal(replica.billableVcpus, 2);
  assert.equal(replica.monthlyYear12, 146);
});

test('CDK Python scan detects VER_14, Python keyword args and InstanceType.of', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'stacks/db_stack.py': `
from aws_cdk import Stack
from aws_cdk import aws_ec2 as ec2
from aws_cdk import aws_rds as rds


class DbStack(Stack):
    def __init__(self, scope, id):
        super().__init__(scope, id)
        rds.DatabaseInstance(
            self,
            "OrdersDb",
            engine=rds.DatabaseInstanceEngine.postgres(
                version=rds.PostgresEngineVersion.VER_14
            ),
            instance_type=ec2.InstanceType.of(
                ec2.InstanceClass.M6G, ec2.InstanceSize.XLARGE
            ),
            multi_az=True,
        )
`,
  });
  const res = runCliJson(['--repo', dir, '--region', 'eu-central-1', '--as-of', '2027-01-01']);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.summary.exposedInstances, 1);
  const inst = res.json.instances[0];
  assert.equal(inst.id, 'OrdersDb');
  assert.equal(inst.source, 'cdk');
  assert.equal(inst.instanceClass, 'db.m6g.xlarge');
  assert.equal(inst.vcpus, 4);
  assert.equal(inst.multiAz, true);
  assert.equal(inst.billableVcpus, 8);
  assert.equal(inst.monthlyYear12, 712.48);
  assert.equal(inst.annualYear12, 8549.76);
  assert.equal(inst.annualYear3, 17099.52);
});

test('CDK scan resolves const aliases and falls back for standalone VER_14 constants', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'lib/alias.ts': `
import * as rds from 'aws-cdk-lib/aws-rds';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
const pg14 = rds.PostgresEngineVersion.VER_14;
new rds.DatabaseInstance(this, 'AliasedDb', {
  engine: rds.DatabaseInstanceEngine.postgres({ version: pg14 }),
  instanceType: ec2.InstanceType.of(ec2.InstanceClass.M6G, ec2.InstanceSize.LARGE),
  multiAz: true,
});
`,
  });
  const aliased = runCliJson(['--repo', dir, '--region', 'us-east-1']);
  assert.equal(aliased.status, 1, aliased.stderr);
  assert.equal(aliased.json.summary.exposedInstances, 1, 'alias must not create a duplicate exposure');
  assert.equal(aliased.json.instances[0].id, 'AliasedDb');
  assert.equal(aliased.json.instances[0].instanceClass, 'db.m6g.large');
  assert.equal(aliased.json.instances[0].billableVcpus, 4);

  const dir2 = tmpDir();
  writeFiles(dir2, {
    'lib/only-version.ts': `
export const pgVersion = rds.PostgresEngineVersion.VER_14;
`,
  });
  const standalone = runCliJson(['--repo', dir2, '--region', 'us-east-1']);
  assert.equal(standalone.status, 1, standalone.stderr);
  assert.equal(standalone.json.summary.exposedInstances, 1);
  assert.equal(standalone.json.summary.unknownVcpuInstances, 1);
  assert.equal(standalone.json.instances[0].vcpus, null);
  assert.ok(standalone.json.instances[0].engineVersion === '14');
  assert.ok(standalone.json.warnings.some((w) => /outside a DatabaseInstance construct/i.test(w)));
});

test('CloudFormation YAML scan handles Parameters Ref, Multi-AZ and read replicas', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'cfn/database.yaml': `AWSTemplateFormatVersion: '2010-09-09'
Parameters:
  PgVersion:
    Type: String
    Default: '14.10'
Resources:
  OrdersDb:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: postgres
      EngineVersion: !Ref PgVersion
      DBInstanceClass: db.r6g.large
      MultiAZ: true
  OrdersReplica:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: postgres
      EngineVersion: '14.10'
      DBInstanceClass: db.t3.medium
      SourceDBInstanceIdentifier: !Ref OrdersDb
`,
  });
  const res = runCliJson(['--repo', dir, '--region', 'us-west-2', '--as-of', '2027-01-01']);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.summary.exposedInstances, 2);
  assert.equal(res.json.summary.billableVcpus, 6);
  assert.equal(res.json.summary.monthlyYear12, 438);
  assert.equal(res.json.summary.annualYear12, 5256);
  assert.equal(res.json.summary.annualYear3, 10512);
  assert.equal(res.json.summary.remainingTotal, 21024);
  const primary = res.json.instances.find((i) => i.id === 'OrdersDb');
  const replica = res.json.instances.find((i) => i.id === 'OrdersReplica');
  assert.ok(primary);
  assert.ok(replica);
  assert.equal(primary.source, 'cloudformation');
  assert.equal(primary.file, 'cfn/database.yaml');
  assert.equal(primary.engineVersion, '14.10');
  assert.equal(primary.multiAz, true);
  assert.equal(primary.billableVcpus, 4);
  assert.equal(replica.role, 'read-replica');
  assert.equal(replica.billableVcpus, 2);
});

test('CloudFormation JSON scan handles Ref parameters and exact pricing', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'cfn/database.json': JSON.stringify(
      {
        AWSTemplateFormatVersion: '2010-09-09',
        Parameters: {
          PgVersion: { Type: 'String', Default: '14.10' },
        },
        Resources: {
          OrdersDb: {
            Type: 'AWS::RDS::DBInstance',
            Properties: {
              DBInstanceIdentifier: 'orders-prod',
              Engine: 'postgres',
              EngineVersion: { Ref: 'PgVersion' },
              DBInstanceClass: 'db.m6i.2xlarge',
              MultiAZ: false,
            },
          },
        },
      },
      null,
      2
    ),
  });
  const res = runCliJson(['--repo', dir, '--region', 'eu-west-1', '--as-of', '2027-01-01']);
  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.json.summary.exposedInstances, 1);
  const inst = res.json.instances[0];
  assert.equal(inst.id, 'orders-prod');
  assert.equal(inst.source, 'cloudformation');
  assert.equal(inst.file, 'cfn/database.json');
  assert.equal(inst.vcpus, 8);
  assert.equal(inst.billableVcpus, 8);
  assert.equal(inst.monthlyYear12, 654.08);
  assert.equal(inst.annualYear12, 7848.96);
  assert.equal(inst.annualYear3, 15697.92);
  assert.equal(inst.remainingTotal, 31395.84);
});

test('CDK scan detects AuroraPostgresEngineVersion in DatabaseCluster and as a standalone constant', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'lib/aurora.ts': `
import * as rds from 'aws-cdk-lib/aws-rds';
const v = rds.AuroraPostgresEngineVersion.VER_14_6;
new rds.DatabaseCluster(this, 'Aur', {
  engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_13_9 }),
});
`,
  });
  const res = runCliJson(['--repo', dir]);
  assert.strictEqual(res.status, 1, res.stdout);
  // CDK defaults: 2 instances of db.t3.medium, plus the standalone VER_14_6 constant.
  assert.deepEqual(
    res.json.instances.map((i) => [i.id, i.engine, i.engineVersion, i.billableVcpus]),
    [
      ['Aur-1', 'aurora-postgresql', '13.9', 2],
      ['Aur-2', 'aurora-postgresql', '13.9', 2],
      ['cdk-pg14-ref-line-3', 'aurora-postgresql', '14.6', null],
    ]
  );
});

test('clean PG16/PG17 repo across Terraform, CDK and CloudFormation exits 0', () => {
  const dir = tmpDir();
  writeFiles(dir, {
    'infra/main.tf': `
resource "aws_db_instance" "pg16" {
  identifier     = "modern-pg16"
  engine         = "postgres"
  engine_version = "16.4"
  instance_class = "db.r6g.large"
  multi_az       = true
}
`,
    'lib/modern.ts': `
import * as rds from 'aws-cdk-lib/aws-rds';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
new rds.DatabaseInstance(this, 'ModernDb', {
  engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_17 }),
  instanceType: ec2.InstanceType.of(ec2.InstanceClass.M7G, ec2.InstanceSize.LARGE),
  multiAz: true,
});
`,
    'cfn/modern.yml': `Resources:
  ModernCfnDb:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: postgres
      EngineVersion: '16.3'
      DBInstanceClass: db.t3.small
`,
  });
  const res = runCliJson(['--repo', dir, '--region', 'us-east-1']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.json.summary.exposedInstances, 0);
  assert.equal(res.json.summary.supportedInstances, 3);
  assert.equal(res.json.summary.scannedInstances, 3);
  assert.equal(res.json.summary.pricedInstances, 0);
  assert.equal(res.json.summary.remainingTotal, null);
  assert.deepEqual(res.json.instances, []);
  assert.equal(res.json.source.filesScanned.byKind.terraform, 1);
  assert.equal(res.json.source.filesScanned.byKind.cdk, 1);
  assert.equal(res.json.source.filesScanned.byKind.cloudformation, 1);

  const text = runCli(['--repo', dir, '--region', 'us-east-1']);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /CLEAN: no PostgreSQL 11-14/);
});

test('CLI usage errors return exit code 2 and help/version return 0', () => {
  const noArgs = runCli([]);
  assert.equal(noArgs.status, 2);
  assert.match(noArgs.stderr, /Provide --rds-json/);
  assert.match(noArgs.stderr, /Usage:/);

  const unknown = runCli(['--bogus']);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Unknown option/);

  const missingValue = runCli(['--rds-json']);
  assert.equal(missingValue.status, 2);
  assert.match(missingValue.stderr, /requires a value/);

  const help = runCli(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage:/);
  assert.match(help.stdout, /--rds-json/);

  const version = runCli(['--version']);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), '1.2.0');
  for (const f of ['package.json', 'package-lock.json']) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')).version, cli.VERSION);
  }
});

test('invalid paths, invalid JSON, conflicting flags and unsupported regions return exit code 2', () => {
  const dir = tmpDir();
  const badJson = path.join(dir, 'bad.json');
  fs.writeFileSync(badJson, '{ not json');
  const validJson = writeJson(dir, 'valid.json', { DBInstances: [] });
  const notADir = path.join(dir, 'file.txt');
  fs.writeFileSync(notADir, 'hello');

  const missingFile = runCli(['--rds-json', path.join(dir, 'missing.json')]);
  assert.equal(missingFile.status, 2);
  assert.match(missingFile.stderr, /Could not read --rds-json file/);

  const invalidJson = runCli(['--rds-json', badJson]);
  assert.equal(invalidJson.status, 2);
  assert.match(invalidJson.stderr, /Invalid JSON/);

  const wrongShape = runCli(['--rds-json', writeJson(dir, 'wrong.json', { nope: [] })]);
  assert.equal(wrongShape.status, 2);
  assert.match(wrongShape.stderr, /Expected AWS RDS JSON/);

  const missingJsonValue = runCli(['--rds-json', '--md']);
  assert.equal(missingJsonValue.status, 2);
  assert.match(missingJsonValue.stderr, /--rds-json requires a value/);

  const bothInputs = runCli(['--rds-json', validJson, '--repo', dir]);
  assert.equal(bothInputs.status, 2);
  assert.match(bothInputs.stderr, /Choose either --rds-json or --repo/);

  const bothFormats = runCli(['--rds-json', validJson, '--md', '--json']);
  assert.equal(bothFormats.status, 2);
  assert.match(bothFormats.stderr, /Choose either --md or --json/);

  const missingRepo = runCli(['--repo', path.join(dir, 'nope')]);
  assert.equal(missingRepo.status, 2);
  assert.match(missingRepo.stderr, /Cannot access repository/);

  const fileAsRepo = runCli(['--repo', notADir]);
  assert.equal(fileAsRepo.status, 2);
  assert.match(fileAsRepo.stderr, /not a directory/);

  const badRegion = runCli(['--rds-json', validJson, '--region', 'us-esat-1']);
  assert.equal(badRegion.status, 2);
  assert.match(badRegion.stderr, /Unsupported AWS region/);

  const emptyStdin = runCli(['--rds-json', '-', '--json'], { input: '' });
  assert.equal(emptyStdin.status, 2);
  assert.match(emptyStdin.stderr, /No JSON content/);
});

test('README has no em dashes and documents usage and sample Markdown output', () => {
  const readme = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
  assert.ok(!/[\u2013\u2014]/.test(readme), 'README must not contain en or em dashes');
  assert.match(readme, /npx github:stephanet88\/rds-pg14-audit/);
  assert.match(readme, /Sample Markdown output/);
  assert.match(readme, /\/usr\/bin\/env node|--rds-json/);
});

test('footer: last line of terminal output on exposure, never in --json, --md or clean runs', () => {
  const footer = /ackly\.app|buy\.stripe\.com/;
  const exposed = ['--rds-json', writeJson(tmpDir(), 'rds.json', sampleRdsJson)];
  const text = runCli(exposed);
  assert.equal(text.status, 1);
  assert.match(text.stdout.trimEnd().split('\n').at(-1), /https:\/\/ackly\.app\/rds\/$/);
  assert.equal(text.stdout.match(/ackly\.app/g).length, 1);

  const { stdout, stderr, json } = runCliJson(exposed);
  assert.equal(stderr, '');
  assert.ok(json.summary.remainingTotal > 0);
  assert.equal(stdout, `${JSON.stringify(json, null, 2)}\n`);
  assert.doesNotMatch(stdout, footer);
  assert.doesNotMatch(runCli([...exposed, '--md']).stdout, footer);

  const clean = runCli(['--rds-json', writeJson(tmpDir(), 'rds.json', { DBInstances: [] })]);
  assert.equal(clean.status, 0);
  assert.doesNotMatch(clean.stdout, footer);
});

test('README and SKILL.md: no long dashes, no unregistered npm package name, skill frontmatter present', () => {
  for (const f of ['README.md', 'SKILL.md']) {
    const text = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.doesNotMatch(text, /[\u2013\u2014]/);
    assert.doesNotMatch(text, /npx (--?\S+ )*rds-pg14-audit/);
    assert.match(text, /npx (--?\S+ )*github:stephanet88\/rds-pg14-audit/);
  }
  assert.match(fs.readFileSync(path.join(__dirname, 'SKILL.md'), 'utf8'), /^---\nname: rds-pg14-audit\ndescription: .+\n---\n/);
});

// Scans an in-memory repo; returns parsed --json output plus exit status.
function scanRepo(files, region = 'us-east-1') {
  const dir = tmpDir();
  writeFiles(dir, files);
  return { ...runCliJson(['--repo', dir, ...(region ? ['--region', region] : [])]), dir };
}

const brief = (res) => res.json.instances.map((i) => [i.id, i.engine, i.engineVersion, i.instanceClass, i.billableVcpus]);

// [vCPU Years 1-2, vCPU Year 3, ACU Years 1-2, ACU Year 3], AWS Price List API, 2026-12-15.
const AWS_RATES = {
  'us-east-1': [0.1, 0.2, 0.085, 0.17],
  'us-east-2': [0.1, 0.2, 0.085, 0.17],
  'us-west-1': [0.112, 0.224, 0.095, 0.19],
  'us-west-2': [0.1, 0.2, 0.085, 0.17],
  'ca-central-1': [0.108, 0.216, 0.092, 0.184],
  'sa-east-1': [0.21, 0.419, 0.178, 0.356],
  'eu-west-1': [0.112, 0.224, 0.095, 0.19],
  'eu-west-2': [0.118, 0.235, 0.1, 0.2],
  'eu-west-3': [0.118, 0.235, 0.1, 0.2],
  'eu-central-1': [0.122, 0.244, 0.104, 0.207],
  'eu-north-1': [0.103, 0.206, 0.087, 0.175],
  'eu-south-1': [0.118, 0.235, 0.1, 0.2],
  'ap-south-1': [0.114, 0.228, 0.097, 0.194],
  'ap-southeast-1': [0.12, 0.24, 0.102, 0.204],
  'ap-southeast-2': [0.12, 0.24, 0.102, 0.204],
  'ap-northeast-1': [0.12, 0.24, 0.102, 0.204],
};
const ratesOf = (p) => [p.ratePerVcpuHourYear12, p.ratePerVcpuHourYear3, p.ratePerAcuHourYear12, p.ratePerAcuHourYear3];

test('major region vCPU and Serverless v2 ACU rates match the AWS price list', () => {
  for (const [region, rates] of Object.entries(AWS_RATES)) assert.deepEqual(ratesOf(cli.PRICING[region]), rates, region);
});

test('README rate table lists every built-in region with the same rates as the CLI', () => {
  const readme = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
  const formatRate = (n) => (n == null ? 'n/a' : `$${n.toFixed(4).replace(/0$/, '')}`);
  for (const [region, p] of Object.entries(cli.PRICING)) {
    const row = `| \`${region}\` | ${p.label} | ${ratesOf(p).map(formatRate).join(' | ')} |`;
    assert.ok(readme.includes(row), row);
  }
  assert.ok(readme.includes(`- ${cli.SUPPORTED_REGIONS.length} regions have built-in rates.`));
});

const PG14_TF =
  'resource "aws_db_instance" "db" {\n  identifier = "orders"\n  engine = "postgres"\n  engine_version = "14.10"\n  instance_class = "db.r6g.xlarge"\n}\n';
const provider = (region) => `provider "aws" {\n  region = "${region}"\n}\n`;

test('Terraform providers.tf region: newly added regions are priced at their own rate', () => {
  // db.r6g.xlarge, Single-AZ: 4 vCPU x rate x 8760 hours.
  const annual = {
    'us-east-2': [3504, 7008],
    'eu-west-2': [4134.72, 8234.4],
    'ca-central-1': [3784.32, 7568.64],
    'ap-southeast-2': [4204.8, 8409.6],
    'ap-northeast-1': [4204.8, 8409.6],
  };
  for (const [region, expected] of Object.entries(annual)) {
    const res = scanRepo({ 'main.tf': PG14_TF, 'providers.tf': provider(region) }, null);
    assert.equal(res.status, 1, res.stderr);
    assert.equal(res.json.region, region);
    assert.deepEqual([res.json.summary.annualYear12, res.json.summary.annualYear3], expected, region);
    assert.deepEqual(res.json.warnings, []);
  }
});

const UNKNOWN_REGION_WARN = /^WARN: no built-in rates for AWS region "xx-new-1" \((.+)\)\. Using us-east-1 rates/;

test('providers.tf region without built-in rates warns and uses us-east-1, explicit --region exits 2', () => {
  const second = PG14_TF.replace('"db"', '"db2"');
  const tf = scanRepo({ 'main.tf': PG14_TF + second, 'providers.tf': provider('xx-new-1') }, null);
  assert.equal(tf.status, 1, tf.stderr);
  assert.equal(tf.json.region, 'us-east-1');
  assert.equal(tf.json.summary.annualYear12, 7008);
  assert.equal(tf.json.warnings.length, 1, 'same warning is reported once');
  assert.equal(tf.json.warnings[0].match(UNKNOWN_REGION_WARN)[1], 'AWS provider region in main.tf');

  const text = runCli(['--repo', tf.dir]);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /- WARN: no built-in rates for AWS region "xx-new-1"/);
  assert.match(text.stdout.trimEnd(), /\/rds\/$/);
  assert.match(runCli(['--repo', tf.dir, '--md']).stdout, /- WARN: no built-in rates/);

  const explicit = runCli(['--repo', tf.dir, '--region', 'xx-new-1']);
  assert.equal(explicit.status, 2);
  assert.equal(explicit.stdout, '');
  for (const region of cli.SUPPORTED_REGIONS) assert.ok(explicit.stderr.split('\n')[0].includes(region), region);
  assert.equal(runCliJson(['--repo', tf.dir, '--region', 'eu-west-2']).json.region, 'eu-west-2');
});

test('unknown region fallback also covers CDK, CloudFormation, AWS_REGION and AvailabilityZone', () => {
  const cdk = (code) => ({ 'stack.ts': `const env = { region: 'xx-new-1' };\n${code}\n` });
  const db = { Type: 'AWS::RDS::DBInstance', Properties: { Engine: 'postgres', EngineVersion: '14.1', DBInstanceClass: 'db.r6g.large' } };
  const cluster = { Type: 'AWS::RDS::DBCluster', Properties: { Engine: 'aurora-postgresql', EngineVersion: '14.6' } };
  const json = (r) => ({ 't.json': JSON.stringify({ AWSTemplateFormatVersion: '2010-09-09', Resources: { Db: r } }) });
  const yaml = (r) => ({
    't.yaml': [
      "AWSTemplateFormatVersion: '2010-09-09'",
      'Resources:',
      '  Db:',
      `    Type: ${r.Type}`,
      '    Properties:',
      ...Object.entries(r.Properties).map(([k, v]) => `      ${k}: '${v}'`),
      '',
    ].join('\n'),
  });
  const env = { AWS_REGION: 'xx-new-1' };
  const cases = [
    [cdk("new rds.DatabaseInstance(this, 'Db', { engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_14 }) });")],
    [cdk("new rds.DatabaseCluster(this, 'Db', { engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_14_6 }) });")],
    [cdk('foo(rds.PostgresEngineVersion.VER_14);')],
    [json(db), { env }],
    [json(cluster), { env }],
    [yaml(db), { env }],
    [yaml(cluster), { env }],
  ];
  for (const [files, options] of cases) {
    const dir = tmpDir();
    writeFiles(dir, files);
    const res = runCliJson(['--repo', dir], options);
    const label = JSON.stringify(files);
    assert.equal(res.status, 1, label + res.stderr);
    assert.equal(res.json.region, 'us-east-1');
    assert.equal(res.json.warnings.filter((w) => UNKNOWN_REGION_WARN.test(w)).length, 1, label);
  }

  const row = { DBInstanceIdentifier: 'a', Engine: 'postgres', EngineVersion: '14.1', DBInstanceClass: 'db.r6g.large', AvailabilityZone: 'xx-new-1a' };
  const res = runCliJson(['--rds-json', writeJson(tmpDir(), 'rds.json', [row])]);
  assert.equal(res.status, 1);
  assert.match(res.json.warnings[0], UNKNOWN_REGION_WARN);
});

test('Terraform module: terraform-aws-modules/rds/aws on PG14 with Multi-AZ and sibling variables.tf', () => {
  const res = scanRepo(
    {
      'main.tf': `
module "db" {
  source  = "terraform-aws-modules/rds/aws"
  version = "~> 6.0"

  identifier           = "orders"
  engine               = "postgres"
  engine_version       = var.pg_version
  family               = "postgres14"
  major_engine_version = "14"
  instance_class       = "db.r6g.xlarge"
  multi_az             = true

  parameters = [{ name = "autovacuum", value = 1 }]
}
`,
      'variables.tf': 'variable "pg_version" {\n  type    = string\n  default = "14.12"\n}\n',
      'providers.tf': 'provider "aws" {\n  region = "eu-west-1"\n}\n',
    },
    null
  );
  assert.equal(res.status, 1, res.stderr);
  assert.deepEqual(brief(res), [['orders', 'postgres', '14.12', 'db.r6g.xlarge', 8]]);
  assert.equal(res.json.instances[0].region, 'eu-west-1');
  assert.equal(res.json.instances[0].line, 2);
  assert.equal(res.json.instances[0].annualYear12, 7848.96);
});

test('Terraform module: version falls back to major_engine_version, then family', () => {
  const mod = (body) => `module "db" {\n  source = "terraform-aws-modules/rds/aws"\n  instance_class = "db.m6g.large"\n  ${body}\n}\n`;
  const major = scanRepo({ 'a.tf': mod('engine = "postgres"\n  major_engine_version = "14"') });
  assert.deepEqual(brief(major), [['module.db', 'postgres', '14', 'db.m6g.large', 2]]);
  const family = scanRepo({ 'a.tf': mod('family = "postgres14"') });
  assert.deepEqual(brief(family), [['module.db', 'postgres', '14', 'db.m6g.large', 2]]);
  assert.match(family.json.instances[0].notes[0], /inferred/);
});

test('Terraform module: rds-aurora PG14 bills every entry of the instances map', () => {
  const res = scanRepo({
    'aurora.tf': `
module "aurora" {
  source         = "terraform-aws-modules/rds-aurora/aws"
  name           = "orders"
  engine         = "aurora-postgresql"
  engine_version = "14.9"
  instance_class = "db.r6g.large"
  instances = {
    one = {}
    2   = { instance_class = "db.r6g.2xlarge" }
  }
}
`,
  });
  assert.equal(res.status, 1, res.stderr);
  assert.deepEqual(brief(res), [
    ['module.aurora/one', 'aurora-postgresql', '14.9', 'db.r6g.large', 2],
    ['module.aurora/2', 'aurora-postgresql', '14.9', 'db.r6g.2xlarge', 8],
  ]);
  assert.equal(res.json.summary.annualYear12, 8760);
  assert.equal(res.json.summary.annualYear3, 17520);
  assert.equal(res.json.instances[0].calendar.extendedSupportStarts, '2027-03-01');
  const text = runCli(['--repo', res.dir]).stdout;
  assert.match(text, /Aurora PostgreSQL 14\.9 .* Aurora instance \(x1\)/);
  assert.match(text.trimEnd(), /https:\/\/ackly\.app\/rds\/$/);
});

test('Terraform module: aws_rds_engine_version data source and serverless v2', () => {
  const res = scanRepo(
    {
      'aurora.tf': `
data "aws_rds_engine_version" "pg" {
  engine  = "aurora-postgresql"
  version = "14.6"
}
module "aurora" {
  source         = "terraform-aws-modules/rds-aurora/aws"
  engine         = data.aws_rds_engine_version.pg.engine
  engine_version = data.aws_rds_engine_version.pg.version
  instance_class = "db.serverless"
  instances      = { one = {} }
}
`,
    },
    'eu-central-1'
  );
  assert.equal(res.status, 1, res.stderr);
  assert.deepEqual(brief(res), [['module.aurora/one', 'aurora-postgresql', '14.6', 'db.serverless', null]]);
  assert.match(res.json.instances[0].notes.join(' '), /ACU-hour consumed: \$0\.104 Years 1-2, \$0\.207 Year 3 in eu-central-1/);
  assert.equal(res.json.summary.pricedInstances, 0);
  assert.equal(res.json.summary.unpricedInstances, 1);
  assert.equal(res.json.summary.annualYear12, null);
  assert.equal(res.json.summary.remainingTotal, null);
});

test('Terraform module: in-house wrapper is counted once, from the caller version', () => {
  const child = `
variable "engine_version" { 
  default = "14.5"
}
resource "aws_db_instance" "this" {
  engine         = "postgres"
  engine_version = var.engine_version
  instance_class = "db.m6g.large"
}
`;
  const call = (v) => `module "db" {\n  source = "../modules/database"\n  ${v}\n  instance_class = "db.r6g.large"\n}\n`;
  const pg14 = scanRepo({ 'live/main.tf': call('engine_version = "14.10"'), 'modules/database/main.tf': child });
  assert.deepEqual(brief(pg14), [['module.db', 'postgres', '14.10', 'db.r6g.large', 2]]);
  const pg16 = scanRepo({ 'live/main.tf': call('engine_version = "16.4"'), 'modules/database/main.tf': child });
  assert.equal(pg16.status, 0, pg16.stdout);
  assert.equal(pg16.json.summary.supportedInstances, 1);
  const dflt = scanRepo({ 'live/main.tf': call(''), 'modules/database/main.tf': child });
  assert.deepEqual(brief(dflt), [['aws_db_instance.this', 'postgres', '14.5', 'db.m6g.large', 2]]);
});

test('Terraform aws_rds_cluster: Aurora PG14 bills linked cluster instances from sibling files', () => {
  const res = scanRepo({
    'cluster.tf': `
resource "aws_rds_cluster" "main" {
  cluster_identifier = "orders-aurora"
  engine             = "aurora-postgresql"
  engine_version     = "14.6"
}
resource "aws_rds_cluster" "legacy" {
  cluster_identifier = "legacy"
  engine             = "aurora-postgresql"
  engine_version     = "13.9"
}
`,
    'instances.tf': `
resource "aws_rds_cluster_instance" "node" {
  count              = 2
  cluster_identifier = aws_rds_cluster.main.id
  instance_class     = "db.r6g.xlarge"
  engine             = aws_rds_cluster.main.engine
}
`,
  });
  assert.equal(res.status, 1, res.stderr);
  assert.deepEqual(brief(res), [
    ['orders-aurora/node-1', 'aurora-postgresql', '14.6', 'db.r6g.xlarge', 4],
    ['orders-aurora/node-2', 'aurora-postgresql', '14.6', 'db.r6g.xlarge', 4],
    ['legacy', 'aurora-postgresql', '13.9', null, null],
  ]);
  assert.equal(res.json.summary.annualYear12, 7008);
});

test('CloudFormation: Aurora PG14 DBCluster bills its DBInstances, YAML and JSON', () => {
  const yaml = `Resources:
  Cluster:
    Type: AWS::RDS::DBCluster
    Properties:
      Engine: aurora-postgresql
      EngineVersion: '14.9'
  Writer:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: aurora-postgresql
      DBClusterIdentifier: !Ref Cluster
      DBInstanceClass: db.r6g.large
  Reader:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: aurora-postgresql
      DBClusterIdentifier:
        Ref: Cluster
      DBInstanceClass: db.r6g.xlarge
`;
  const instance = (cls) => ({
    Type: 'AWS::RDS::DBInstance',
    Properties: { Engine: 'aurora-postgresql', DBClusterIdentifier: { Ref: 'Cluster' }, DBInstanceClass: cls },
  });
  const json = JSON.stringify({
    Resources: {
      Cluster: { Type: 'AWS::RDS::DBCluster', Properties: { Engine: 'aurora-postgresql', EngineVersion: '14.9' } },
      Writer: instance('db.r6g.large'),
      Reader: instance('db.r6g.xlarge'),
    },
  });
  for (const files of [{ 'a.yaml': yaml }, { 'a.json': json }]) {
    const res = scanRepo(files);
    assert.equal(res.status, 1, res.stderr);
    assert.deepEqual(brief(res), [
      ['Cluster/Writer', 'aurora-postgresql', '14.9', 'db.r6g.large', 2],
      ['Cluster/Reader', 'aurora-postgresql', '14.9', 'db.r6g.xlarge', 4],
    ]);
    assert.deepEqual(res.json.warnings, []);
  }
});

test('CDK DatabaseCluster: writer and readers, TypeScript and Python', () => {
  const ts = scanRepo({
    'lib/a.ts': `
new rds.DatabaseCluster(this, 'Orders', {
  engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_14_6 }),
  writer: rds.ClusterInstance.provisioned('writer', {
    instanceType: ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.XLARGE),
  }),
  readers: [rds.ClusterInstance.serverlessV2('reader')],
});
`,
  });
  assert.equal(ts.status, 1, ts.stderr);
  assert.deepEqual(brief(ts), [
    ['Orders/writer', 'aurora-postgresql', '14.6', 'db.r6g.xlarge', 4],
    ['Orders/reader', 'aurora-postgresql', '14.6', 'db.serverless', null],
  ]);
  const py = scanRepo({
    'a.py': `
engine = rds.DatabaseClusterEngine.aurora_postgres(version=rds.AuroraPostgresEngineVersion.VER_14_9)
rds.DatabaseCluster(self, "Orders", engine=engine, instances=3,
    instance_props=rds.InstanceProps(instance_type=ec2.InstanceType("r6g.large")))
`,
  });
  assert.equal(py.json.summary.exposedInstances, 3, py.stdout);
  assert.equal(py.json.summary.billableVcpus, 6);
});

test('AWS JSON: Aurora PostgreSQL rows are billed 1x per instance', () => {
  const row = (id, cls, v) => ({ DBInstanceIdentifier: id, DBInstanceClass: cls, Engine: 'aurora-postgresql', EngineVersion: v, MultiAZ: true });
  const file = writeJson(tmpDir(), 'rds.json', [row('w', 'db.r6g.large', '14.9'), row('s', 'db.serverless', '14.9'), row('n', 'db.r6g.large', '16.4')]);
  const res = runCliJson(['--rds-json', file]);
  assert.equal(res.status, 1);
  assert.deepEqual(res.json.instances.map((i) => [i.id, i.billableVcpus]), [['w', 2], ['s', null]]);
  assert.equal(res.json.summary.supportedInstances, 1);
});

test('negative: MySQL, PG15/16, non-database and disabled modules are CLEAN', () => {
  const mod = (name, body) => `module "${name}" {\n  ${body.join('\n  ')}\n}\n`;
  const rds = 'source = "terraform-aws-modules/rds/aws"';
  const aurora = 'source = "terraform-aws-modules/rds-aurora/aws"';
  const res = scanRepo({
    'main.tf': [
      mod('mysql', [rds, 'engine = "mysql"', 'engine_version = "8.0"', 'family = "mysql8.0"']),
      mod('mariadb', [rds, 'engine = "mariadb"', 'engine_version = "11.4"']),
      mod('mssql', [rds, 'engine = "sqlserver-se"', 'engine_version = "14.00.3460.9.v1"', 'major_engine_version = "14.00"']),
      mod('aurora_mysql', [aurora, 'engine = "aurora-mysql"', 'engine_version = "8.0"']),
      mod('pg15', [rds, 'engine = "postgres"', 'engine_version = "15.8"', 'family = "postgres15"']),
      mod('pg16', [aurora, 'engine = "aurora-postgresql"', 'engine_version = "16.4"']),
      mod('off', [rds, 'create_db_instance = false', 'engine = "postgres"', 'engine_version = "14.9"']),
      mod('params', ['source = "terraform-aws-modules/rds/aws//modules/db_parameter_group"', 'family = "postgres14"']),
      mod('vpc', ['source = "terraform-aws-modules/vpc/aws"', 'version = "14.1"', 'name = "x"']),
      mod('eks', ['source = "terraform-aws-modules/eks/aws"', 'engine_version = "14.1"']),
      'resource "aws_rds_cluster" "my" {\n  engine = "aurora-mysql"\n  engine_version = "5.7"\n}\n',
      'resource "aws_rds_cluster" "pg" {\n  engine = "aurora-postgresql"\n  engine_version = "16.4"\n}\n',
    ].join('\n'),
    'a.yml': "Resources:\n  C:\n    Type: AWS::RDS::DBCluster\n    Properties:\n      Engine: aurora-postgresql\n      EngineVersion: '16.4'\n",
    'a.ts': "new rds.DatabaseCluster(this, 'A', { engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_16_4 }) });",
  });
  assert.equal(res.status, 0, res.stdout);
  assert.deepEqual(res.json.warnings, []);
  assert.equal(res.json.summary.supportedInstances, 5);
  assert.match(runCli(['--repo', res.dir]).stdout, /^CLEAN:/m);
});

test('unreadable PostgreSQL version prints INCONCLUSIVE instead of CLEAN', () => {
  const { dir } = scanRepo({
    'main.tf': 'module "db" {\n  source = "terraform-aws-modules/rds/aws"\n  engine = "postgres"\n  engine_version = var.v\n}\n',
  });
  const res = runCli(['--repo', dir]);
  assert.equal(res.status, 3);
  assert.match(res.stdout, /^INCONCLUSIVE:/m);
  assert.doesNotMatch(res.stdout, /CLEAN:/);
  const md = runCli(['--repo', dir, '--md']);
  assert.equal(md.status, 3);
  assert.match(md.stdout, /Inconclusive:/);
});

// ---------------------------------------------------------------------------
// v1.2.0 repair tests, one per repair point
// ---------------------------------------------------------------------------

test('repair 1 date: --as-of remaining months, partial month, ended versions and bad dates', () => {
  const dir = tmpDir();
  const row = (id, ver) => ({ DBInstanceIdentifier: id, DBInstanceClass: 'db.r6g.xlarge', Engine: 'postgres', EngineVersion: ver, AvailabilityZone: 'us-east-1a', MultiAZ: false });
  const file = writeJson(dir, 'dates.json', [row('pg13', '13.23'), row('pg14', '14.25')]);
  const feb = runCliJson(['--rds-json', file, '--as-of', '2027-02-28']);
  assert.equal(feb.status, 1, feb.stderr);
  assert.equal(feb.json.asOf, '2027-02-28');
  assert.equal(feb.json.summary.asOf, '2027-02-28');
  assert.equal(feb.json.summary.threeYearTotal, undefined);
  const pg13 = feb.json.instances.find((i) => i.id === 'pg13');
  const pg14 = feb.json.instances.find((i) => i.id === 'pg14');
  assert.equal('threeYearTotal' in pg13, false);
  assert.equal(pg13.chargesStart, '2026-03-01');
  assert.equal(pg13.chargesEnd, '2029-02-28');
  assert.equal(pg13.monthsYear12, 12.0357);
  assert.equal(pg13.monthsYear3, 12);
  assert.equal(pg13.remainingTotal, 10522.43);
  assert.equal(pg14.chargesStart, '2027-03-01');
  assert.equal(pg14.chargesEnd, '2030-02-28');
  assert.equal(pg14.remainingTotal, 14016);
  assert.equal(pg14.monthsYear12, 24);
  assert.equal(pg14.monthsYear3, 12);
  const earlier = runCliJson(['--rds-json', file, '--as-of', '2027-01-01']);
  assert.equal(earlier.json.instances.find((i) => i.id === 'pg14').remainingTotal, 14016);

  const pg11 = writeJson(dir, 'pg11.json', [row('pg11', '11.22')]);
  const ended = runCliJson(['--rds-json', pg11, '--as-of', '2028-03-01']);
  assert.equal(ended.json.instances[0].remainingTotal, 0);
  assert.equal(ended.json.instances[0].ended, true);
  assert.match(ended.json.instances[0].notes.join(' '), /ended on 2027-03-31.*AWS no longer offers it there; look at this instance today/i);
  const endedText = runCli(['--rds-json', pg11, '--as-of', '2028-03-01']);
  assert.equal(endedText.status, 1);
  assert.doesNotMatch(endedText.stdout, /will incur/i);
  assert.match(endedText.stdout, /NO ACTIVE EXTENDED SUPPORT CHARGE/);
  const liveText = runCli(['--rds-json', file, '--as-of', '2027-01-01']);
  assert.match(liveText.stdout, /Still to pay until Extended Support ends \(counted from 2027-01-01\)/);
  assert.doesNotMatch(liveText.stdout, /3-year/);
  const liveMd = runCli(['--rds-json', file, '--as-of', '2027-01-01', '--md']);
  assert.match(liveMd.stdout, /Still to pay until Extended Support ends \(counted from 2027-01-01\)/);
  assert.doesNotMatch(liveMd.stdout, /3-year/);

  const bad1 = runCli(['--rds-json', file, '--as-of', '2027-02-30']);
  assert.equal(bad1.status, 2);
  assert.match(bad1.stderr, /Invalid --as-of date/);
  const bad2 = runCli(['--rds-json', file, '--as-of', 'tomorrow']);
  assert.equal(bad2.status, 2);
});

test('repair 2 unknown is never zero: all unpriced and mixed priced/unpriced', () => {
  const dir = tmpDir();
  const serverless = writeJson(dir, 'serverless.json', [
    { DBInstanceIdentifier: 's1', DBInstanceClass: 'db.serverless', Engine: 'aurora-postgresql', EngineVersion: '14.9', AvailabilityZone: 'eu-west-1a' },
    { DBInstanceIdentifier: 's2', DBInstanceClass: 'db.serverless', Engine: 'aurora-postgresql', EngineVersion: '14.9', AvailabilityZone: 'eu-west-1b' },
  ]);
  const s = runCliJson(['--rds-json', serverless, '--as-of', '2027-01-01']);
  assert.equal(s.status, 1);
  assert.equal(s.json.summary.pricedInstances, 0);
  assert.equal(s.json.summary.unpricedInstances, 2);
  for (const k of ['hourlyYear12', 'monthlyYear12', 'annualYear12', 'hourlyYear3', 'monthlyYear3', 'annualYear3', 'remainingTotal']) {
    assert.equal(s.json.summary[k], null, k);
  }
  const st = runCli(['--rds-json', serverless, '--as-of', '2027-01-01']);
  assert.match(st.stdout, /not known, see below/);
  assert.doesNotMatch(st.stdout, /\$0\.00/);
  assert.match(st.stdout, /Billable vCPUs: not known/);
  // An instance without a price whose Extended Support is over is not "will incur".
  assert.equal(runCliJson(['--rds-json', serverless, '--as-of', '2030-03-01']).json.summary.incurringInstances, 0);
  const sm = runCli(['--rds-json', serverless, '--as-of', '2027-01-01', '--md']);
  assert.match(sm.stdout, /not known, see below/);
  assert.doesNotMatch(sm.stdout, /\$0\.00/);

  const mixed = writeJson(dir, 'mixed.json', [
    { DBInstanceIdentifier: 'known', DBInstanceClass: 'db.t3.micro', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1a' },
    { DBInstanceIdentifier: 'mystery', DBInstanceClass: 'db.z9.super', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1a' },
  ]);
  const m = runCliJson(['--rds-json', mixed, '--as-of', '2027-01-01']);
  assert.equal(m.json.summary.pricedInstances, 1);
  assert.equal(m.json.summary.unpricedInstances, 1);
  assert.equal(m.json.summary.remainingTotal, 7008);
  assert.equal(m.json.instances.find((i) => i.id === 'mystery').remainingTotal, null);
  const mt = runCli(['--rds-json', mixed, '--as-of', '2027-01-01']);
  assert.match(mt.stdout, /Still to pay until Extended Support ends \(counted from 2027-01-01\): \$7,008\.00 \(1 instance\(s\) left out, no price for them\)/);
  const mm = runCli(['--rds-json', mixed, '--as-of', '2027-01-01', '--md']);
  assert.match(mm.stdout, /\*\*Still to pay until Extended Support ends \(counted from 2027-01-01\): \$7,008\.00 \(1 instance\(s\) left out, no price for them\)\*\*/);
});

test('repair 3 Extended Support switched off is listed, out of sums and counted (JSON, Terraform, CloudFormation, CDK)', () => {
  const NOTE = /^Extended Support is switched off here\. AWS schedules a required major upgrade instead, with downtime\. If that upgrade fails, AWS switches Extended Support on and the charges start\.$/;
  const dir = tmpDir();
  const offRow = (id) => ({ DBInstanceIdentifier: id, DBInstanceClass: 'db.r6g.large', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1a', EngineLifecycleSupport: 'open-source-rds-extended-support-disabled' });
  const json = writeJson(dir, 'off.json', [offRow('off-json'), { DBInstanceIdentifier: 'on-json', DBInstanceClass: 'db.r6g.large', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1a' }]);
  const j = runCliJson(['--rds-json', json, '--region', 'us-east-1', '--as-of', '2027-01-01']);
  assert.equal(j.status, 1);
  assert.equal(j.json.summary.exposedInstances, 2);
  assert.equal(j.json.summary.pricedInstances, 1);
  assert.equal(j.json.summary.extendedSupportOff, 1);
  assert.equal(j.json.summary.remainingTotal, 7008);
  const offJ = j.json.instances.find((i) => i.id === 'off-json');
  assert.equal(offJ.extendedSupportOff, true);
  assert.equal(offJ.remainingTotal, null);
  assert.equal(offJ.notes.filter((n) => NOTE.test(n)).length, 1);
  const text = runCli(['--rds-json', json, '--region', 'us-east-1', '--as-of', '2027-01-01']);
  assert.match(text.stdout, /Extended Support switched off for 1 instance\(s\), not in totals/);

  const tf = scanRepo({
    'main.tf': `
resource "aws_db_instance" "off" {
  identifier              = "tf-off"
  engine                  = "postgres"
  engine_version          = "14.9"
  instance_class          = "db.r6g.large"
  engine_lifecycle_support = "open-source-rds-extended-support-disabled"
}
resource "aws_rds_cluster" "aurora" {
  cluster_identifier       = "aur-off"
  engine                   = "aurora-postgresql"
  engine_version           = "14.9"
  engine_lifecycle_support = "open-source-rds-extended-support-disabled"
}
resource "aws_rds_cluster_instance" "a" {
  identifier         = "aur-off-a"
  cluster_identifier = aws_rds_cluster.aurora.id
  instance_class     = "db.r6g.large"
}
resource "aws_rds_cluster_instance" "b" {
  identifier         = "aur-off-b"
  cluster_identifier = aws_rds_cluster.aurora.id
  instance_class     = "db.r6g.large"
}
`,
  });
  assert.equal(tf.json.summary.extendedSupportOff, 3);
  assert.equal(tf.json.summary.pricedInstances, 0);
  assert.equal(tf.json.summary.remainingTotal, null);
  assert.ok(tf.json.instances.every((i) => i.extendedSupportOff === true && i.notes.some((n) => NOTE.test(n))));

  const cfnYaml = scanRepo({
    'a.yaml': `Resources:
  OffDb:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: postgres
      EngineVersion: '14.9'
      DBInstanceClass: db.r6g.large
      EngineLifecycleSupport: open-source-rds-extended-support-disabled
  OffCluster:
    Type: AWS::RDS::DBCluster
    Properties:
      Engine: aurora-postgresql
      EngineVersion: '14.9'
      EngineLifecycleSupport: open-source-rds-extended-support-disabled
  W:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: aurora-postgresql
      DBClusterIdentifier: !Ref OffCluster
      DBInstanceClass: db.r6g.large
  R:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: aurora-postgresql
      DBClusterIdentifier: !Ref OffCluster
      DBInstanceClass: db.r6g.large
`,
  });
  assert.equal(cfnYaml.json.summary.extendedSupportOff, 3);
  assert.equal(cfnYaml.json.summary.remainingTotal, null);
  const cfnJson = scanRepo({
    'a.json': JSON.stringify({
      Resources: {
        OffDb: { Type: 'AWS::RDS::DBInstance', Properties: { Engine: 'postgres', EngineVersion: '14.9', DBInstanceClass: 'db.r6g.large', EngineLifecycleSupport: 'open-source-rds-extended-support-disabled' } },
      },
    }),
  });
  assert.equal(cfnJson.json.summary.extendedSupportOff, 1);

  const cdkTs = scanRepo({
    's.ts': `new rds.DatabaseInstance(this, 'OffTs', {
  engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_14_9 }),
  instanceType: ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.LARGE),
  engineLifecycleSupport: rds.EngineLifecycleSupport.OPEN_SOURCE_RDS_EXTENDED_SUPPORT_DISABLED,
});
new rds.DatabaseCluster(this, 'OffClusterTs', {
  engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_14_9 }),
  writer: rds.ClusterInstance.provisioned('writer', { instanceType: ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.LARGE) }),
  engineLifecycleSupport: rds.EngineLifecycleSupport.OPEN_SOURCE_RDS_EXTENDED_SUPPORT_DISABLED,
});
`,
  });
  assert.equal(cdkTs.json.summary.extendedSupportOff, 2);
  const cdkPy = scanRepo({
    's.py': `rds.DatabaseInstance(self, "OffPy",
    engine=rds.DatabaseInstanceEngine.postgres(version=rds.PostgresEngineVersion.VER_14_9),
    instance_type=ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.LARGE),
    engine_lifecycle_support=rds.EngineLifecycleSupport.OPEN_SOURCE_RDS_EXTENDED_SUPPORT_DISABLED)
rds.DatabaseInstance(self, "OffPyString",
    engine=rds.DatabaseInstanceEngine.postgres(version=rds.PostgresEngineVersion.VER_14_9),
    instance_type=ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.LARGE),
    engine_lifecycle_support='open-source-rds-extended-support-disabled')
`,
  });
  assert.equal(cdkPy.json.summary.extendedSupportOff, 2);
});

test('repair 4 regions: the four added regions are priced and no-region is warned once', () => {
  assert.equal(cli.SUPPORTED_REGIONS.length, 40);
  const expected = {
    'sa-west-1': ['sa-west-1a', 0.11, 0.22, 160.6, 7708.8],
    'eu-central-1-ist-1': ['eu-central-1-ist-1a', 0.128, 0.256, 186.88, 8970.24],
    'ap-southeast-1-han-1': ['ap-southeast-1-han-1a', 0.12, 0.24, 175.2, 8409.6],
    'us-west-2-lax-1': ['us-west-2-lax-1a', 0.12, 0.24, 175.2, 8409.6],
  };
  for (const [region, [az, r12, r3, monthly, remaining]] of Object.entries(expected)) {
    const file = writeJson(tmpDir(), 'r.json', [{ DBInstanceIdentifier: 'r-' + region, DBInstanceClass: 'db.r6g.large', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: az }]);
    const res = runCliJson(['--rds-json', file, '--as-of', '2027-01-01']);
    assert.equal(res.status, 1, res.stderr);
    assert.equal(res.json.region, region);
    assert.deepEqual(res.json.warnings, []);
    assert.equal(res.json.instances[0].ratePerVcpuHourYear12, r12);
    assert.equal(res.json.instances[0].ratePerVcpuHourYear3, r3);
    assert.equal(res.json.summary.monthlyYear12, monthly);
    assert.equal(res.json.summary.remainingTotal, remaining);
  }
  const noRegion = writeJson(tmpDir(), 'nr.json', [
    { DBInstanceIdentifier: 'nr1', DBInstanceClass: 'db.t3.micro', Engine: 'postgres', EngineVersion: '14.9' },
    { DBInstanceIdentifier: 'nr2', DBInstanceClass: 'db.t3.micro', Engine: 'postgres', EngineVersion: '14.9' },
  ]);
  const nr = runCliJson(['--rds-json', noRegion, '--as-of', '2027-01-01']);
  assert.equal(nr.json.region, 'us-east-1');
  assert.equal(nr.json.warnings.filter((w) => w === 'WARN: no region found, us-east-1 prices used, give --region').length, 1);
  const tf = scanRepo({ 'main.tf': 'resource "aws_db_instance" "d" {\n  engine = "postgres"\n  engine_version = "14.9"\n  instance_class = "db.t3.micro"\n}\n' }, null);
  assert.equal(tf.json.region, 'us-east-1');
  assert.equal(tf.json.warnings.filter((w) => /no region found, us-east-1 prices used, give --region/.test(w)).length, 1);
});

test('repair 5 classes: full AWS vCPU map, all 74 old entries unchanged, Multi-AZ DB cluster members labelled', () => {
  const old74 = [
  ['db.t3.micro', 2], ['db.t3.small', 2], ['db.t3.medium', 2], ['db.t3.large', 2], ['db.t3.xlarge', 4], ['db.t3.2xlarge', 8],
  ['db.t4g.micro', 2], ['db.t4g.small', 2], ['db.t4g.medium', 2], ['db.t4g.large', 2], ['db.t4g.xlarge', 4], ['db.t4g.2xlarge', 8],
  ['db.m5.large', 2], ['db.m5.xlarge', 4], ['db.m5.2xlarge', 8], ['db.m5.4xlarge', 16], ['db.m5.8xlarge', 32], ['db.m5.12xlarge', 48],
  ['db.m5.16xlarge', 64], ['db.m5.24xlarge', 96], ['db.m6g.large', 2], ['db.m6g.xlarge', 4], ['db.m6g.2xlarge', 8], ['db.m6g.4xlarge', 16],
  ['db.m6g.8xlarge', 32], ['db.m6g.12xlarge', 48], ['db.m6g.16xlarge', 64], ['db.m6i.large', 2], ['db.m6i.xlarge', 4], ['db.m6i.2xlarge', 8],
  ['db.m6i.4xlarge', 16], ['db.m6i.8xlarge', 32], ['db.m6i.12xlarge', 48], ['db.m6i.16xlarge', 64], ['db.m6i.24xlarge', 96], ['db.m6i.32xlarge', 128],
  ['db.m7g.large', 2], ['db.m7g.xlarge', 4], ['db.m7g.2xlarge', 8], ['db.m7g.4xlarge', 16], ['db.m7g.8xlarge', 32], ['db.m7g.12xlarge', 48],
  ['db.m7g.16xlarge', 64], ['db.r5.large', 2], ['db.r5.xlarge', 4], ['db.r5.2xlarge', 8], ['db.r5.4xlarge', 16], ['db.r5.8xlarge', 32],
  ['db.r5.12xlarge', 48], ['db.r5.16xlarge', 64], ['db.r5.24xlarge', 96], ['db.r6g.large', 2], ['db.r6g.xlarge', 4], ['db.r6g.2xlarge', 8],
  ['db.r6g.4xlarge', 16], ['db.r6g.8xlarge', 32], ['db.r6g.12xlarge', 48], ['db.r6g.16xlarge', 64], ['db.r6i.large', 2], ['db.r6i.xlarge', 4],
  ['db.r6i.2xlarge', 8], ['db.r6i.4xlarge', 16], ['db.r6i.8xlarge', 32], ['db.r6i.12xlarge', 48], ['db.r6i.16xlarge', 64], ['db.r6i.24xlarge', 96],
  ['db.r6i.32xlarge', 128], ['db.r7g.large', 2], ['db.r7g.xlarge', 4], ['db.r7g.2xlarge', 8], ['db.r7g.4xlarge', 16], ['db.r7g.8xlarge', 32],
  ['db.r7g.12xlarge', 48], ['db.r7g.16xlarge', 64],
  ];
  assert.equal(old74.length, 74);
  for (const [cls, vcpus] of old74) assert.equal(cli.lookupVcpu(cls), vcpus, cls);
  assert.equal(Object.keys(cli.VCPU_TABLE).length, 316);
  const added = {
    'db.x2g.large': 2, 'db.x2g.2xlarge': 8, 'db.m5d.large': 2, 'db.c6gd.medium': 1, 'db.m2.4xlarge': 8,
    'db.t2.micro': 1, 'db.r7i.48xlarge': 192, 'db.m8g.24xlarge': 96, 'db.r6idn.16xlarge': 64, 'db.x2iedn.xlarge': 4,
  };
  for (const [cls, vcpus] of Object.entries(added)) assert.equal(cli.lookupVcpu(cls), vcpus, cls);

  const file = writeJson(tmpDir(), 'maz.json', [
    { DBInstanceIdentifier: 'maz-w', DBInstanceClass: 'db.m5d.large', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1a', DBClusterIdentifier: 'maz-1', MultiAZ: true },
    { DBInstanceIdentifier: 'maz-r1', DBInstanceClass: 'db.m5d.large', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1b', DBClusterIdentifier: 'maz-1' },
    { DBInstanceIdentifier: 'maz-r2', DBInstanceClass: 'db.m5d.large', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1c', DBClusterIdentifier: 'maz-1' },
  ]);
  const res = runCliJson(['--rds-json', file, '--as-of', '2027-01-01']);
  assert.equal(res.status, 1);
  assert.equal(res.json.summary.exposedInstances, 3);
  assert.equal(res.json.summary.billableVcpus, 6);
  assert.equal(res.json.summary.remainingTotal, 21024);
  for (const i of res.json.instances) {
    assert.equal(i.billingMode, 'multi-az-cluster-member');
    assert.equal(i.billableVcpus, 2);
    assert.equal(cli.billingLabel(i), 'Multi-AZ DB cluster member (x1)');
  }
  const text = runCli(['--rds-json', file, '--as-of', '2027-01-01']);
  assert.match(text.stdout, /Multi-AZ DB cluster member \(x1\)/);
});

test('repair 6 unreadable Multi-AZ is priced as Single-AZ with a warning in Terraform, CDK TS, CDK Python and CloudFormation', () => {
  const tf = scanRepo({
    'main.tf': 'variable "ha" {}\nresource "aws_db_instance" "db" {\n  identifier = "ha-db"\n  engine = "postgres"\n  engine_version = "14.9"\n  instance_class = "db.r6g.large"\n  multi_az = var.ha\n}\n',
  });
  assert.equal(tf.json.summary.billableVcpus, 2);
  assert.equal(tf.json.warnings.filter((w) => /aws_db_instance\.db \(ha-db\) multi_az could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on\./.test(w)).length, 1);

  const ts = scanRepo({
    'a.ts': `new rds.DatabaseInstance(this, 'TsCond', {
  engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_14_9 }),
  instanceType: ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.LARGE),
  multiAz: props.multiAz,
});`,
  });
  assert.equal(ts.json.summary.billableVcpus, 2);
  assert.equal(ts.json.warnings.filter((w) => /CDK DatabaseInstance "TsCond" multiAz could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on\./.test(w)).length, 1);

  const py = scanRepo({
    'a.py': `rds.DatabaseInstance(self, "PyCond",
    engine=rds.DatabaseInstanceEngine.postgres(version=rds.PostgresEngineVersion.VER_14_9),
    instance_type=ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.LARGE),
    multi_az=ha)`,
  });
  assert.equal(py.json.summary.billableVcpus, 2);
  assert.equal(py.json.warnings.filter((w) => /CDK DatabaseInstance "PyCond" multiAz could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on\./.test(w)).length, 1);

  const cfn = scanRepo({
    'a.yaml': `Parameters:
  MultiAz:
    Type: String
Resources:
  CfnCond:
    Type: AWS::RDS::DBInstance
    Properties:
      Engine: postgres
      EngineVersion: '14.9'
      DBInstanceClass: db.r6g.large
      MultiAZ: !Ref MultiAz
`,
  });
  assert.equal(cfn.json.summary.billableVcpus, 2);
  assert.equal(cfn.json.warnings.filter((w) => /CloudFormation resource CfnCond MultiAZ could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on\./.test(w)).length, 1);

  const cfnJson = scanRepo({
    'a.json': JSON.stringify({
      Parameters: { MultiAz: { Type: 'String' } },
      Resources: {
        CfnJsonCond: { Type: 'AWS::RDS::DBInstance', Properties: { Engine: 'postgres', EngineVersion: '14.9', DBInstanceClass: 'db.r6g.large', MultiAZ: { Ref: 'MultiAz' } } },
      },
    }),
  });
  assert.equal(cfnJson.json.summary.billableVcpus, 2);
  assert.equal(cfnJson.json.warnings.filter((w) => /CloudFormation resource CfnJsonCond MultiAZ could not be read; priced as Single-AZ; the real price is double if Multi-AZ is on\./.test(w)).length, 1);
});

test('repair 7 pending major upgrade note and money unchanged', () => {
  const file = writeJson(tmpDir(), 'pending.json', [
    { DBInstanceIdentifier: 'p16', DBInstanceClass: 'db.r6g.xlarge', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1a', PendingModifiedValues: { EngineVersion: '16.4' } },
    { DBInstanceIdentifier: 'p14', DBInstanceClass: 'db.r6g.xlarge', Engine: 'postgres', EngineVersion: '14.9', AvailabilityZone: 'us-east-1a', PendingModifiedValues: { EngineVersion: '14.20' } },
  ]);
  const res = runCliJson(['--rds-json', file, '--as-of', '2027-01-01']);
  const p16 = res.json.instances.find((i) => i.id === 'p16');
  const p14 = res.json.instances.find((i) => i.id === 'p14');
  assert.match(p16.notes.join(' '), /Pending change to EngineVersion 16\.4 in PendingModifiedValues\. The charge ends once this upgrade is applied\./);
  assert.match(p14.notes.join(' '), /Pending change to EngineVersion 14\.20 in PendingModifiedValues\./);
  assert.doesNotMatch(p14.notes.join(' '), /charge ends once/);
  assert.equal(p16.remainingTotal, 14016);
  assert.equal(p14.remainingTotal, 14016);
  assert.equal(res.json.summary.remainingTotal, 28032);
});

test('repair 8 count cap is 1000 with a warning above it', () => {
  const ok = scanRepo({ 'main.tf': 'resource "aws_db_instance" "many" {\n  count = 150\n  engine = "postgres"\n  engine_version = "14.9"\n  instance_class = "db.t3.micro"\n}\n' });
  assert.equal(ok.json.summary.exposedInstances, 150);
  assert.deepEqual(ok.json.warnings, []);
  const capped = scanRepo({ 'main.tf': 'resource "aws_db_instance" "many" {\n  count = 1500\n  engine = "postgres"\n  engine_version = "14.9"\n  instance_class = "db.t3.micro"\n}\n' });
  assert.equal(capped.status, 1);
  assert.equal(capped.json.summary.exposedInstances, 1000);
  assert.equal(capped.json.instances.at(-1).id, 'aws_db_instance.many-1000');
  assert.equal(capped.json.warnings.filter((w) => /aws_db_instance\.many count 1500 is above 1000; capped at 1000\./.test(w)).length, 1);
  const mod = scanRepo({ 'main.tf': 'module "aurora" {\n  source = "terraform-aws-modules/rds-aurora/aws"\n  engine = "aurora-postgresql"\n  engine_version = "14.9"\n  instance_class = "db.r6g.large"\n  cluster_size = 1005\n}\n' });
  assert.equal(mod.json.summary.exposedInstances, 1000);
  assert.equal(mod.json.warnings.filter((w) => /module\.aurora cluster_size 1005 is above 1000; capped at 1000\./.test(w)).length, 1);
  const cdk = scanRepo({ 'a.ts': "new rds.DatabaseCluster(this, 'Big', { engine: rds.DatabaseClusterEngine.auroraPostgres({ version: rds.AuroraPostgresEngineVersion.VER_14_9 }), instances: 1005, instanceProps: { instanceType: ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.LARGE) } });" });
  assert.equal(cdk.json.summary.exposedInstances, 1000);
  assert.equal(cdk.json.warnings.filter((w) => /CDK DatabaseCluster "Big": instances 1005 is above 1000; capped at 1000\./.test(w)).length, 1);
});

test('repair 9 PostgreSQL 10 and older are listed and left out of the sums', () => {
  const file = writeJson(tmpDir(), 'old.json', [
    { DBInstanceIdentifier: 'pg10', DBInstanceClass: 'db.t3.micro', Engine: 'postgres', EngineVersion: '10.21', AvailabilityZone: 'us-east-1a' },
    { DBInstanceIdentifier: 'pg96', DBInstanceClass: 'db.t3.micro', Engine: 'postgres', EngineVersion: '9.6.24', AvailabilityZone: 'us-east-1a' },
  ]);
  const res = runCliJson(['--rds-json', file, '--region', 'us-east-1', '--as-of', '2027-01-01']);
  assert.equal(res.status, 1);
  assert.equal(res.json.summary.exposedInstances, 2);
  assert.equal(res.json.summary.pricedInstances, 0);
  assert.equal(res.json.summary.unpricedInstances, 2);
  assert.equal(res.json.summary.remainingTotal, null);
  assert.equal(res.json.summary.monthlyYear12, null);
  for (const i of res.json.instances) {
    assert.equal(i.calendar, null);
    assert.equal(i.billableVcpus, null);
    assert.equal(i.remainingTotal, null);
  }
  assert.ok(res.json.warnings.some((w) => /Instance pg10: PostgreSQL 10 is older than the tracked PG 11-14 calendar; listed here and left out of the sums\./.test(w)));
  assert.ok(res.json.warnings.some((w) => /Instance pg96: PostgreSQL 9 is older than the tracked PG 11-14 calendar; listed here and left out of the sums\./.test(w)));
  const tf = scanRepo({ 'main.tf': 'resource "aws_db_instance" "old" {\n  engine = "postgres"\n  engine_version = "10.18"\n  instance_class = "db.t3.micro"\n}\n' });
  assert.equal(tf.json.summary.unpricedInstances, 1);
  assert.equal(tf.json.summary.remainingTotal, null);
  assert.match(tf.json.warnings.join(' '), /aws_db_instance\.old uses PostgreSQL 10, older than the tracked PG 11-14 calendar; listed here and left out of the sums\./);
  const cfn = scanRepo({ 'a.yaml': "Resources:\n  OldCfn:\n    Type: AWS::RDS::DBInstance\n    Properties:\n      Engine: postgres\n      EngineVersion: '10.21'\n      DBInstanceClass: db.t3.micro\n" });
  assert.equal(cfn.json.summary.unpricedInstances, 1);
  assert.equal(cfn.json.summary.remainingTotal, null);
  assert.match(cfn.json.warnings.join(' '), /CloudFormation resource OldCfn uses PostgreSQL 10, older than the tracked PG 11-14 calendar; listed here and left out of the sums\./);
  const cdk = scanRepo({ 'a.ts': "new rds.DatabaseInstance(this, 'OldTs', { engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_10_21 }), instanceType: ec2.InstanceType.of(ec2.InstanceClass.T3, ec2.InstanceSize.MICRO), multiAz: false });" });
  assert.equal(cdk.json.summary.unpricedInstances, 1);
  assert.equal(cdk.json.summary.remainingTotal, null);
  assert.match(cdk.json.warnings.join(' '), /CDK DatabaseInstance "OldTs" uses PostgreSQL 10, older than the tracked PG 11-14 calendar; listed here and left out of the sums\./);
});

test('repair 10 INCONCLUSIVE exits 3 and a broken CloudFormation-like .json is never CLEAN', () => {
  const tfDir = tmpDir();
  writeFiles(tfDir, { 'main.tf': 'resource "aws_db_instance" "x" {\n  engine = "postgres"\n  engine_version = var.v\n}\n' });
  for (const args of [[], ['--md'], ['--json']]) {
    const res = runCli(['--repo', tfDir, ...args]);
    assert.equal(res.status, 3, JSON.stringify(args));
  }
  const brokenDir = tmpDir();
  writeFiles(brokenDir, { 'template.json': '{"AWSTemplateFormatVersion": "2010-09-09", "Resources": {"Db": {"Type": "AWS::RDS::DBInstance", ' });
  const broken = runCli(['--repo', brokenDir]);
  assert.equal(broken.status, 3);
  assert.match(broken.stdout, /^INCONCLUSIVE:/m);
  assert.doesNotMatch(broken.stdout, /CLEAN:/);
  assert.match(broken.stdout, /template\.json: JSON file has CloudFormation markers but could not be parsed; skipped\./);
  const brokenJson = runCliJson(['--repo', brokenDir]);
  assert.equal(brokenJson.status, 3);
  assert.ok(brokenJson.json.warnings.some((w) => /could not be parsed; skipped\.$/.test(w)));
  const plainBrokenDir = tmpDir();
  writeFiles(plainBrokenDir, { 'other.json': '{ not json' });
  const plainBroken = runCli(['--repo', plainBrokenDir]);
  assert.equal(plainBroken.status, 0);
  assert.match(plainBroken.stdout, /^CLEAN:/m);
});

test('repair 11 README states the new behaviour and only what AWS says about discounts', () => {
  const readme = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
  assert.match(readme, /--as-of <YYYY-MM-DD>/);
  assert.match(readme, /- 40 regions have built-in rates\./);
  assert.match(readme, /ap-southeast-6/);
  assert.match(readme, /not known, see below/);
  assert.match(readme, /INCONCLUSIVE/);
  assert.match(readme, /\| 3 \|/);
  assert.doesNotMatch(readme, /Savings Plan/i);
  assert.match(readme, /https:\/\/aws\.amazon\.com\/rds\/postgresql\/pricing\//);
  assert.doesNotMatch(readme, /3-year total/i);
  assert.doesNotMatch(readme, /Estimated 3-year/i);
  assert.match(readme, /extendedSupportOff/);
  assert.match(readme, /engineLifecycleSupport/);
});

(async () => {
  let passed = 0;
  const failures = [];
  for (let i = 0; i < tests.length; i += 1) {
    const t = tests[i];
    try {
      await t.fn();
      passed += 1;
      process.stdout.write(`ok ${i + 1} - ${t.name}\n`);
    } catch (err) {
      failures.push({ name: t.name, err });
      process.stdout.write(`not ok ${i + 1} - ${t.name}\n`);
      process.stdout.write(`${err && err.stack ? err.stack : String(err)}\n`);
    }
  }
  for (const dir of tmpDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
  process.stdout.write(`\n${passed}/${tests.length} tests passed\n`);
  if (failures.length > 0) {
    process.stdout.write(`${failures.length} test(s) failed\n`);
    process.exitCode = 1;
  }
})();
