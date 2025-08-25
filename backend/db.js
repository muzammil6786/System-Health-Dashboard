const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { DB_FILE = './monitor.db' } = process.env;

const db = new sqlite3.Database(path.resolve(DB_FILE));

db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS machines (
        machine_id TEXT PRIMARY KEY,
        os TEXT,
        disk_encryption TEXT,
        disk_encryption_detail TEXT,
        os_version TEXT,
        antivirus TEXT,
        antivirus_detail TEXT,
        sleep_minutes INTEGER,
        sleep_detail TEXT,
        issues TEXT,              -- JSON array string
        last_checkin TEXT
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        machine_id TEXT,
        os TEXT,
        disk_encryption TEXT,
        disk_encryption_detail TEXT,
        os_version TEXT,
        antivirus TEXT,
        antivirus_detail TEXT,
        sleep_minutes INTEGER,
        sleep_detail TEXT,
        issues TEXT,
        timestamp TEXT
    )`);

    db.run(`CREATE INDEX IF NOT EXISTS idx_reports_machine_id ON reports(machine_id)`);
});

module.exports = db;
