require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 4000;
const API_KEY = process.env.API_KEY || "test-key"; // fallback

const latestRef = JSON.parse(fs.readFileSync(path.join(__dirname, 'latest.json')));

app.use(cors());
app.use(express.json({ limit: '256kb' }));

// ----------------- Helpers -----------------
function ensureAuth(req, res, next) {
    const key = req.header('x-api-key');
    if (!key || key !== API_KEY) return res.status(401).json({ error: 'Unauthorized' });
    next();
}

function classifyOsFamily(osString = '') {
    const s = osString.toLowerCase();
    if (s.includes('windows')) return 'windows';
    if (s.includes('macos') || s.includes('os x')) return 'macos';
    return 'linux';
}

function isOsOutdated(osString) {
    const fam = classifyOsFamily(osString);
    const candidates = latestRef[fam] || [];
    const upToDate = candidates.some(c => osString.toLowerCase().startsWith(c.toLowerCase()));
    return !upToDate;
}

// ----------------- Routes -----------------

// Health check
app.get('/api/health', (_, res) => res.json({ ok: true }));

// Insert new report
app.post('/api/report', ensureAuth, (req, res) => {
    const p = req.body;
    if (!p.machine_id) return res.status(400).json({ error: 'machine_id required' });

    // derive server-side OS status
    const os_update = isOsOutdated(p.os_version) ? 'Outdated' : 'Current';

    const issues = JSON.stringify([
        ...(p.issues || []),
        ...(os_update === 'Outdated' ? ['OS outdated'] : [])
    ]);

    db.serialize(() => {
        // Upsert into machines (latest state)
        const upsert = db.prepare(`
            INSERT INTO machines(
                machine_id, os, disk_encryption, disk_encryption_detail,
                os_version, antivirus, antivirus_detail,
                sleep_minutes, sleep_detail, issues, last_checkin
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(machine_id) DO UPDATE SET
                os=excluded.os,
                disk_encryption=excluded.disk_encryption,
                disk_encryption_detail=excluded.disk_encryption_detail,
                os_version=excluded.os_version,
                antivirus=excluded.antivirus,
                antivirus_detail=excluded.antivirus_detail,
                sleep_minutes=excluded.sleep_minutes,
                sleep_detail=excluded.sleep_detail,
                issues=excluded.issues,
                last_checkin=excluded.last_checkin
        `);

        upsert.run(
            p.machine_id,
            p.os,
            p.disk_encryption,
            p.disk_encryption_detail || '',
            p.os_version,
            p.antivirus,
            p.antivirus_detail || '',
            p.sleep_minutes ?? null,
            p.sleep_detail || '',
            issues,
            p.timestamp
        );
        upsert.finalize();

        // Insert into reports history
        const ins = db.prepare(`
            INSERT INTO reports(
                machine_id, os, disk_encryption, disk_encryption_detail, os_version,
                antivirus, antivirus_detail, sleep_minutes, sleep_detail, issues, timestamp
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
        `);
        ins.run(
            p.machine_id, p.os, p.disk_encryption, p.disk_encryption_detail || '',
            p.os_version, p.antivirus, p.antivirus_detail || '',
            p.sleep_minutes ?? null, p.sleep_detail || '',
            issues, p.timestamp
        );
        ins.finalize();

        res.json({ ok: true, os_update });
    });
});

// List machines (with filters)
app.get('/api/machines', (req, res) => {
    const { os, issue, encrypted, outdated } = req.query;

    const conditions = [];
    const params = [];

    if (os) { conditions.push('LOWER(os) LIKE ?'); params.push(`%${os.toLowerCase()}%`); }
    if (encrypted === 'true') conditions.push("disk_encryption = 'Enabled'");
    if (encrypted === 'false') conditions.push("disk_encryption != 'Enabled'");
    if (issue === 'true') conditions.push("issues IS NOT NULL AND issues != '[]'");
    if (outdated === 'true') conditions.push("LOWER(issues) LIKE '%os outdated%'");

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `SELECT * FROM machines ${where} ORDER BY last_checkin DESC`;

    db.all(sql, params, (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        const data = rows.map(r => ({
            machine_id: r.machine_id,
            os: r.os,
            disk_encryption: r.disk_encryption,
            os_version: r.os_version,
            antivirus: r.antivirus,
            sleep_minutes: r.sleep_minutes,
            issues: JSON.parse(r.issues || '[]'),
            last_checkin: r.last_checkin
        }));
        res.json({ count: data.length, data });
    });
});

// Machine details 
app.get('/api/machines/:id', (req, res) => {
    const id = req.params.id;
    db.get('SELECT * FROM machines WHERE machine_id = ?', [id], (err, machine) => {
        if (err) return res.status(500).json({ error: err.message });
        if (!machine) return res.status(404).json({ error: 'Not found' });

        db.all(
            'SELECT * FROM reports WHERE machine_id = ? ORDER BY timestamp DESC LIMIT 100',
            [id],
            (err2, reports) => {
                if (err2) return res.status(500).json({ error: err2.message });
                res.json({
                    machine: {
                        machine_id: machine.machine_id,
                        os: machine.os,
                        disk_encryption: machine.disk_encryption,
                        os_version: machine.os_version,
                        antivirus: machine.antivirus,
                        sleep_minutes: machine.sleep_minutes,
                        issues: JSON.parse(machine.issues || '[]'),
                        last_checkin: machine.last_checkin
                    },
                    reports: reports.map(r => ({
                        ...r,
                        issues: JSON.parse(r.issues || '[]')
                    }))
                });
            }
        );
    });
});

// CSV export
app.get('/api/export', (req, res) => {
    db.all('SELECT * FROM machines ORDER BY last_checkin DESC', [], (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });

        const header = [
            'machine_id', 'os', 'disk_encryption', 'os_version', 'antivirus',
            'sleep_minutes', 'issues', 'last_checkin'
        ];
        const csv = [
            header.join(','),
            ...rows.map(r => [
                r.machine_id,
                `"${(r.os || '').replace(/"/g, '""')}"`,
                r.disk_encryption || '',
                `"${(r.os_version || '').replace(/"/g, '""')}"`,
                r.antivirus || '',
                r.sleep_minutes ?? '',
                `"${(r.issues || '').replace(/"/g, '""')}"`,
                r.last_checkin || ''
            ].join(','))
        ].join('\n');

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename="machines.csv"');
        res.send(csv);
    });
});

app.listen(PORT, () => {
    console.log(`Backend listening on http://localhost:${PORT}`);
});
