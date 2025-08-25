const API_BASE = 'http://localhost:4000';

const els = {
    os: document.getElementById('q-os'),
    issues: document.getElementById('q-issues'),
    outdated: document.getElementById('q-outdated'),
    encrypted: document.getElementById('q-encrypted'),
    refresh: document.getElementById('btn-refresh'),
    export: document.getElementById('btn-export'),
    tbody: document.querySelector('#machines tbody'),
    pagination: document.getElementById('pagination')
};

let machines = [];      
let currentPage = 1;    
const perPage = 7;      // 7 items per page

function qs(params) {
    const q = new URLSearchParams();
    if (els.os.value) q.set('os', els.os.value);
    if (els.issues.checked) q.set('issue', 'true');
    if (els.outdated.checked) q.set('outdated', 'true');
    if (els.encrypted.value) q.set('encrypted', els.encrypted.value);
    return q.toString();
}

async function fetchMachines() {
    const url = `${API_BASE}/api/machines?${qs()}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Failed to load');
    return res.json();
}

function badge(text, type) {
    const cls = type === 'ok' ? 'ok' : type === 'err' ? 'err' : 'warn';
    return `<span class="badge ${cls}">${text}</span>`;
}

function renderRows(list) {
    els.tbody.innerHTML = list.map(m => {
        const enc = m.disk_encryption === 'Enabled'
            ? badge('Encrypted', 'ok') : badge(m.disk_encryption || 'Unknown', 'err');

        const av = /running/i.test(m.antivirus || '')
            ? badge('AV Running', 'ok') : badge(m.antivirus || 'No AV', 'warn');

        const outdated = (m.issues || []).some(x => /os outdated/i.test(x))
            ? badge('Outdated OS', 'err') : badge('Current', 'ok');

        const sleep = (m.sleep_minutes ?? null) !== null ? `${m.sleep_minutes}` : 'Unknown';
        const sleepBadge = (m.sleep_minutes != null && m.sleep_minutes <= 10)
            ? badge(`${sleep} min`, 'ok') : badge(`${sleep} min`, 'warn');

        const issues = (m.issues || []).map(i => badge(i, /outdated|not/i.test(i) ? 'err' : 'warn')).join(' ');

        return `
      <tr>
        <td><code>${m.machine_id}</code></td>
        <td>${m.os}</td>
        <td>${enc}</td>
        <td>${m.os_version} &nbsp; ${outdated}</td>
        <td>${av}</td>
        <td>${sleepBadge}</td>
        <td class="issues">${issues || '<span class="badge ok">OK</span>'}</td>
        <td>${new Date(m.last_checkin).toLocaleString()}</td>
      </tr>
    `;
    }).join('');
}

function renderPagination() {
    const totalPages = Math.ceil(machines.length / perPage);
    els.pagination.innerHTML = '';

    if (totalPages <= 1) return;

    for (let i = 1; i <= totalPages; i++) {
        const btn = document.createElement('button');
        btn.textContent = i;
        btn.className = i === currentPage ? 'active' : '';
        btn.addEventListener('click', () => {
            currentPage = i;
            showPage();
        });
        els.pagination.appendChild(btn);
    }
}

function showPage() {
    const start = (currentPage - 1) * perPage;
    const end = start + perPage;
    renderRows(machines.slice(start, end));
    renderPagination();
}

async function refresh() {
    try {
        const { data } = await fetchMachines();
        machines = data;
        currentPage = 1;
        showPage();
    } catch (e) {
        console.error(e);
        els.tbody.innerHTML = `<tr><td colspan="8">Failed to load data</td></tr>`;
    }
}


function exportCSV(filteredMachines) {
    const dataToExport = filteredMachines && filteredMachines.length ? filteredMachines : machines;

    if (!dataToExport.length) {
        alert("No data to export!");
        return;
    }

    // CSV header
    const headers = [
        "Machine ID",
        "OS",
        "Disk Encryption",
        "OS Version",
        "Antivirus",
        "Sleep (min)",
        "Issues",
        "Last Check-in"
    ];

    const rows = dataToExport.map(m => [
        m.machine_id,
        m.os,
        m.disk_encryption,
        m.os_version,
        m.antivirus,
        m.sleep_minutes ?? "Unknown",
        (m.issues || []).join(" | ") || "OK",
        new Date(m.last_checkin).toLocaleString()
    ]);

    const csvContent = [headers, ...rows]
        .map(r => r.map(x => `"${x}"`).join(","))
        .join("\n");

    // Create blob and force download
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "filtered_machines.csv";
    document.body.appendChild(link);   
    link.click();                      
    document.body.removeChild(link);   
}


function init() {
    els.refresh.addEventListener('click', refresh);
    ['os', 'issues', 'outdated', 'encrypted'].forEach(id => {
        const el = document.getElementById(`q-${id}`) || document.getElementById(id);
        el && el.addEventListener('change', refresh);
    });
    
    // bind export button
    els.export.addEventListener('click', exportCSV);
    refresh();
    setInterval(refresh, 90_000); // auto-refresh every 90s
}

init();
