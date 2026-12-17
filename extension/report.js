'use strict';
// SerPosition – rapport imprimable (PDF) d'un projet sur une période.

const $ = (id) => document.getElementById(id);
const DAY = 86400000;
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const nf = (n) => Number(n || 0).toLocaleString('fr-FR');
const pf = (n, d = 1) => (n === null || n === undefined || Number.isNaN(n) ? '–' : Number(n).toFixed(d).replace('.', ','));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const fmtDay = (t) => { const d = new Date(t); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
const shortUrl = (u) => { try { const x = new URL(u); return (x.pathname + x.search) || '/'; } catch (e) { return u; } };
const plural = (n, w, pl) => `${nf(n)} ${n > 1 ? (pl || w + 's') : w}`;

let data = null;

function pos(p, depth) {
  if (!p) return `<span class="pos pnone">&gt; ${depth || '?'}</span>`;
  const c = p <= 3 ? 'p3' : p <= 10 ? 'p10' : p <= 20 ? 'p20' : 'pfar';
  return `<span class="pos ${c}">${p}</span>`;
}

function deltaHtml(a, b) {
  if (!a || !b) {
    if (!a && b && b.pos && a !== undefined) return '<span class="up">Nouveau</span>';
    return '<span class="muted">–</span>';
  }
  if (a.pos && b.pos) {
    const d = a.pos - b.pos;
    return d > 0 ? `<span class="up">▲ ${d}</span>` : d < 0 ? `<span class="down">▼ ${-d}</span>` : '<span class="muted">=</span>';
  }
  if (!a.pos && b.pos) return '<span class="up">Nouveau</span>';
  if (a.pos && !b.pos) return '<span class="down">Perdu</span>';
  return '<span class="muted">=</span>';
}

function periods() {
  const now = new Date();
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const all = data.project.keywords.flatMap((k) => k.checks.map((c) => c.t));
  const first = all.length ? Math.min(...all) : today0;
  const out = [
    { id: '30', label: '30 derniers jours', from: today0 - 29 * DAY, to: now.getTime() },
    { id: '90', label: '90 derniers jours', from: today0 - 89 * DAY, to: now.getTime() }
  ];
  for (let i = 0; i < 12; i++) {
    const a = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const b = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    if (b.getTime() < first) break;
    out.push({ id: 'm' + i, label: `${MONTHS[a.getMonth()]} ${a.getFullYear()}${i === 0 ? ' (en cours)' : ''}`, from: a.getTime(), to: Math.min(b.getTime() - 1, now.getTime()) });
  }
  return out;
}

function lineChart(series, names, markers) {
  const W = 900, H = 240, m = { l: 46, r: 14, t: 18, b: 28 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const val = (d, i) => (i === 0 ? d.you : d.comp[names[i]]);
  const vals = series.flatMap((d) => names.map((_, i) => val(d, i))).filter((v) => v !== null && v !== undefined);
  // Graduations rondes : 4 pas de 2,5, 5, 10, 15, 20 ou 25 %
  const top = Math.max(...vals, 0);
  const yMax = 4 * ([2.5, 5, 10, 15, 20, 25].find((st) => st * 4 >= top) || 25);
  const t0 = series[0].t, t1 = series[series.length - 1].t;
  const x = (t) => (t1 === t0 ? m.l + pw / 2 : m.l + ((t - t0) / (t1 - t0)) * pw);
  const y = (v) => m.t + ph - (v / yMax) * ph;
  let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Visibilité sur la période">`;
  for (let i = 0; i <= 4; i++) {
    const v = (yMax / 4) * i;
    out += `<line class="${i ? 'grid' : 'axis'}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="tick" x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${pf(v, v % 1 ? 1 : 0)} %</text>`;
  }
  out += `<text class="tick" x="${m.l}" y="${H - 8}">${fmtDay(t0)}</text>`;
  if (t1 !== t0) out += `<text class="tick" x="${W - m.r}" y="${H - 8}" text-anchor="end">${fmtDay(t1)}</text>`;
  for (const n of markers) {
    // Repère aligné sur le relevé du même jour
    const same = series.find((e) => PA.dayKey(e.t) === PA.dayKey(n.t));
    const mk = { ...n, t: same ? same.t : n.t };
    if (mk.t < t0 || mk.t > t1) continue;
    out += `<line class="marker" x1="${x(mk.t)}" x2="${x(mk.t)}" y1="${m.t - 6}" y2="${m.t + ph}"/><text class="marker-label" x="${x(mk.t)}" y="${m.t - 6}" text-anchor="middle">✎<title>${esc(fmtDay(mk.t) + ' : ' + mk.text)}</title></text>`;
  }
  const order = names.map((_, i) => i).slice(1).concat(0);
  for (const i of order) {
    const color = PA.COLORS[i % PA.COLORS.length];
    let d = '', pen = false, dots = '';
    for (const e of series) {
      const v = val(e, i);
      if (v === null || v === undefined) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${x(e.t).toFixed(1)},${y(v).toFixed(1)} `;
      pen = true;
      if (series.length <= 31) dots += `<circle cx="${x(e.t)}" cy="${y(v)}" r="3.5" fill="${color}" stroke="#fff" stroke-width="2"><title>${esc(names[i])} · ${fmtDay(e.t)} : ${pf(v)} %</title></circle>`;
    }
    if (d) out += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${i ? 2 : 2.5}" stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
  }
  return out + '</svg>';
}

function render() {
  const p0 = data.project;
  const per = periods().find((x) => x.id === $('period').value) || periods()[0];
  const scope = $('scope').value;
  const lists = p0.lists || [];
  const keywords = scope === 'all' ? p0.keywords
    : scope === 'none' ? p0.keywords.filter((k) => !k.listId || !lists.some((l) => l.id === k.listId))
    : p0.keywords.filter((k) => k.listId === scope);
  const p = { ...p0, keywords };
  const scopeName = scope === 'all' ? null : scope === 'none' ? 'Sans liste' : (lists.find((l) => l.id === scope) || {}).name;
  const { from, to } = per;

  const mv = PA.movements(p, from, to);
  const ends = mv.map((m) => m.end);
  const starts = mv.map((m) => m.start).filter(Boolean);
  const avg = (arr) => { const f = arr.filter((c) => c && c.pos); return f.length ? f.reduce((s, c) => s + c.pos, 0) / f.length : null; };
  const count = (arr, n) => arr.filter((c) => c && c.pos && c.pos <= n).length;
  const vis = PA.visibility(p, { from, to });
  const vA = vis.length ? vis[0].you : null, vB = vis.length ? vis[vis.length - 1].you : null;
  const ups = mv.filter((m) => m.delta > 0 || m.gained).length;
  const downs = mv.filter((m) => m.delta < 0 || m.lost).length;
  const kpi = (label, a, b, better, fmt = (v) => v) => {
    let d = '';
    if (a !== null && b !== null && a !== undefined && b !== undefined && a !== b) {
      const good = better === 'lower' ? b < a : b > a;
      d = `<div class="kpi-d ${good ? 'up' : 'down'}">${fmt(a)} → ${fmt(b)}</div>`;
    } else if (a !== null && a !== undefined) d = `<div class="kpi-d muted">stable</div>`;
    return `<div class="kpi"><div class="kpi-v">${b === null || b === undefined ? '–' : fmt(b)}</div><div class="kpi-l">${label}</div>${d}</div>`;
  };

  const gains = mv.filter((m) => m.delta > 0 || m.gained).sort((a, b) => (b.gained ? 1000 : b.delta) - (a.gained ? 1000 : a.delta)).slice(0, 10);
  const losses = mv.filter((m) => m.delta < 0 || m.lost).sort((a, b) => (a.lost ? -1000 : a.delta) - (b.lost ? -1000 : b.delta)).slice(0, 10);
  const moveRow = (m) => `<tr><td>${esc(m.k.text)}</td><td class="num">${m.start ? pos(m.start.pos, m.start.depth) : '–'}</td><td class="num">${pos(m.end.pos, m.end.depth)}</td><td class="num">${deltaHtml(m.start, m.end)}</td></tr>`;
  const moveTable = (rows, empty) => rows.length
    ? `<table><thead><tr><th>Mot-clé</th><th class="num">Début</th><th class="num">Fin</th><th class="num">Évolution</th></tr></thead><tbody>${rows.map(moveRow).join('')}</tbody></table>`
    : `<p class="muted small">${empty}</p>`;

  const comps = p.competitors || [];
  const names = [p.domain, ...comps];
  const ct = PA.competitorTable(p, to);
  const notes = (p.notes || []).filter((n) => n.t >= from && n.t <= to && (!n.kwId || keywords.some((k) => k.id === n.kwId)));
  const alerts = (data.alerts || []).filter((a) => a.t >= from && a.t <= to && keywords.some((k) => k.id === a.kwId));
  const alertTypes = {
    top10out: ['sortie du top 10', 'sorties du top 10'], top10in: ['entrée dans le top 10', 'entrées dans le top 10'],
    drop: ['forte baisse', 'fortes baisses'], lost: ['mot-clé perdu', 'mots-clés perdus'], target: ['autre page que la cible', 'autres pages que la cible']
  };
  const canni = PA.cannibalization(p, Math.max(1, Math.round((to - from) / DAY)), to);
  const g = data.gsc;

  let html = `<h1>Rapport de positions – ${esc(p.name)}</h1>
    <p class="sub">${esc(p.domain)} · ${esc((PG.ENGINES[p.country] || PG.ENGINES.fr).label)} · ${esc(per.label)} (${fmtDay(from)} → ${fmtDay(to)})${scopeName ? ` · liste « ${esc(scopeName)} »` : ''}</p>
    <div class="kpis">
      ${kpi('Visibilité estimée', vA, vB, 'higher', (v) => pf(v) + ' %')}
      ${kpi('Position moyenne', avg(starts), avg(ends), 'lower', (v) => pf(v))}
      ${kpi('Mots-clés dans le top 3', starts.length ? count(starts, 3) : null, count(ends, 3), 'higher')}
      ${kpi('Mots-clés dans le top 10', starts.length ? count(starts, 10) : null, count(ends, 10), 'higher')}
      <div class="kpi"><div class="kpi-v">${nf(mv.length)}</div><div class="kpi-l">mots-clés relevés sur la période</div><div class="kpi-d muted">sur ${nf(keywords.length)} suivis</div></div>
      <div class="kpi"><div class="kpi-v up">${nf(ups)}</div><div class="kpi-l">en hausse ou nouveaux</div></div>
      <div class="kpi"><div class="kpi-v down">${nf(downs)}</div><div class="kpi-l">en baisse ou perdus</div></div>
      <div class="kpi"><div class="kpi-v">${nf(alerts.filter((a) => a.type !== 'top10in').length)}</div><div class="kpi-l">alertes sur la période</div></div>
    </div>`;

  if (!mv.length) {
    html += '<p class="muted" style="margin-top:20px">Aucun relevé sur cette période.</p>';
  } else {
    html += `<h2>Visibilité${comps.length ? ' comparée aux concurrents' : ''}</h2>
      <div class="legend">${names.map((d, i) => `<span><i style="background:${PA.COLORS[i % PA.COLORS.length]}"></i>${esc(d)}${i === 0 ? ' (vous)' : ''}</span>`).join('')}</div>
      ${vis.length ? lineChart(vis, names, notes) : ''}
      <p class="muted small">Part des clics estimés selon la position (100 % = tous les mots-clés en 1re position).</p>`;
    if (comps.length) {
      html += `<table><thead><tr><th>Site</th><th class="num">Visibilité</th><th class="num">Top 3</th><th class="num">Top 10</th><th class="num">Position moyenne</th><th class="num">Devant vous sur</th></tr></thead><tbody>
        ${ct.rows.map((r) => `<tr><td><b>${esc(r.domain)}</b>${r.you ? ' <span class="tag">vous</span>' : ''}</td><td class="num">${pf(r.vis)} %</td><td class="num">${r.known ? r.top3 : '–'}</td><td class="num">${r.known ? r.top10 : '–'}</td><td class="num">${r.avg ? pf(r.avg) : '–'}</td><td class="num">${r.you ? '' : r.known ? plural(r.ahead, 'mot-clé', 'mots-clés') : '–'}</td></tr>`).join('')}
      </tbody></table>`;
    }
    html += `<h2>Mouvements</h2><div class="two">
      <div><h3>Plus fortes hausses</h3>${moveTable(gains, 'Aucune hausse sur la période.')}</div>
      <div><h3>Plus fortes baisses</h3>${moveTable(losses, 'Aucune baisse sur la période.')}</div></div>`;
  }

  if (g && g.totals) {
    const top = [...(g.rows || [])].sort((a, b) => b[1] - a[1] || b[2] - a[2]).slice(0, 10);
    html += `<h2>Search Console</h2>
      <p class="muted small">Données de la Search Console du ${esc(g.startDate || '?')} au ${esc(g.endDate || '?')} (dernière actualisation le ${fmtDay(g.fetchedAt)}), tout le site.</p>
      <div class="kpis">
        <div class="kpi"><div class="kpi-v">${nf(g.totals.clicks)}</div><div class="kpi-l">clics</div></div>
        <div class="kpi"><div class="kpi-v">${nf(g.totals.impressions)}</div><div class="kpi-l">impressions</div></div>
        <div class="kpi"><div class="kpi-v">${pf((g.totals.ctr || 0) * 100)} %</div><div class="kpi-l">taux de clic</div></div>
        <div class="kpi"><div class="kpi-v">${pf(g.totals.position)}</div><div class="kpi-l">position moyenne</div></div>
      </div>
      ${top.length ? `<table style="margin-top:12px"><thead><tr><th>Requêtes les plus cliquées</th><th class="num">Clics</th><th class="num">Impr.</th><th class="num">Pos. moy.</th></tr></thead><tbody>
        ${top.map((r) => `<tr><td>${esc(r[0])}</td><td class="num">${nf(r[1])}</td><td class="num">${nf(r[2])}</td><td class="num">${pf(r[3])}</td></tr>`).join('')}</tbody></table>` : ''}`;
  }

  if (alerts.length || notes.length || canni.length) {
    html += '<h2>Événements</h2>';
    if (alerts.length) {
      const byType = {};
      for (const a of alerts) byType[a.type] = (byType[a.type] || 0) + 1;
      html += `<p><b>Alertes :</b> ${Object.entries(byType).map(([t, n]) => `${nf(n)} ${alertTypes[t] ? alertTypes[t][n > 1 ? 1 : 0] : t}`).join(' · ')}</p>`;
    }
    if (notes.length) html += `<p><b>Annotations :</b></p><ul class="plain">${notes.map((n) => `<li>${fmtDay(n.t)} · ${esc(n.text)}${n.kwId ? ` <span class="tag">${esc((keywords.find((k) => k.id === n.kwId) || {}).text || '')}</span>` : ''}</li>`).join('')}</ul>`;
    if (canni.length) html += `<p><b>Cannibalisation :</b> ${plural(canni.length, 'mot-clé', 'mots-clés')} avec plusieurs pages du site (${canni.slice(0, 8).map((c) => `« ${esc(c.k.text)} »`).join(', ')}${canni.length > 8 ? '…' : ''}).</p>`;
  }

  if (mv.length) {
    const sorted = [...mv].sort((a, b) => (a.end.pos || 999) - (b.end.pos || 999));
    html += `<h2>Tous les mots-clés</h2><table><thead><tr><th>Mot-clé</th><th class="num">Début</th><th class="num">Fin</th><th class="num">Évolution</th><th>Page classée</th></tr></thead><tbody>
      ${sorted.map((m) => `<tr><td>${esc(m.k.text)}</td><td class="num">${m.start ? pos(m.start.pos, m.start.depth) : '–'}</td><td class="num">${pos(m.end.pos, m.end.depth)}</td><td class="num">${deltaHtml(m.start, m.end)}</td><td class="url">${m.end.url ? esc(shortUrl(m.end.url)) : '<span class="muted">–</span>'}</td></tr>`).join('')}
    </tbody></table>`;
  }

  html += `<div class="foot">Rapport généré le ${fmtDay(Date.now())} par SerPosition ${esc(chrome.runtime.getManifest().version)}. Positions relevées dans Google (résultats naturels), une fois par jour au plus. © ${new Date().getFullYear()} <a href="https://www.leturfu.com" target="_blank" rel="noopener">LeTurfu</a>.</div>`;
  $('report').innerHTML = html;
  document.title = `Rapport ${p.name} – ${per.label}`;
}

(async () => {
  const id = new URLSearchParams(location.search).get('p');
  const { projects = [] } = await chrome.storage.local.get('projects');
  const project = projects.find((x) => x.id === id);
  if (!project) { $('report').innerHTML = '<p>Projet introuvable.</p>'; return; }
  const histKeys = project.keywords.map((k) => 'h:' + k.id);
  const hist = histKeys.length ? await chrome.storage.local.get(histKeys) : {};
  for (const k of project.keywords) k.checks = hist['h:' + k.id] || k.checks || [];
  const extra = await chrome.storage.local.get(['gsc:' + id, 'alerts:' + id]);
  data = { project, gsc: extra['gsc:' + id] || null, alerts: extra['alerts:' + id] || [] };
  const list = periods();
  $('period').innerHTML = list.map((x) => `<option value="${x.id}">${esc(x.label)}</option>`).join('');
  // Par défaut : le mois précédent en tout début de mois, sinon les 30 derniers jours
  const prevMonth = list.find((x) => x.id === 'm1');
  $('period').value = new Date().getDate() <= 7 && prevMonth ? 'm1' : '30';
  const lists = project.lists || [];
  $('scope').innerHTML = '<option value="all">Tous</option>' + lists.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')
    + (lists.length ? '<option value="none">Sans liste</option>' : '');
  $('period').addEventListener('change', render);
  $('scope').addEventListener('change', render);
  $('print-btn').addEventListener('click', () => window.print());
  render();
})();
