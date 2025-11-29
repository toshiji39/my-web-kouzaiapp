(() => {
  const el = (id) => document.getElementById(id);

  const fmt = (n) => new Intl.NumberFormat('ja-JP').format(n);

  function parseLines(text) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const items = [];
    let warnings = [];
    for (const raw of lines) {
      // Accept formats: "1000", "1000 x 3", "1000*3", "1000,3", "1000 3"
      const s = raw.replace(/，/g, ',').replace(/×/g, 'x').replace(/\s+/g, ' ').replace(/,/g, ' ');
      const m = s.match(/^(\d+(?:\.\d+)?)\s*(?:x|\*|\s)?\s*(\d+)?$/i);
      if (!m) {
        warnings.push(`読み取れません: "${raw}"`);
        continue;
      }
      const len = Math.round(parseFloat(m[1]) * 1000) / 1000; // keep decimal if mm with .
      const qty = m[2] ? parseInt(m[2], 10) : 1;
      if (!(len > 0) || !(qty > 0)) {
        warnings.push(`無効な値: "${raw}"`);
        continue;
      }
      for (let i = 0; i < qty; i++) items.push(len);
    }
    return { items, warnings };
  }

  function firstFitDecreasing({ stockLen, kerf, trimHead, trimTail, pieces }) {
    // Demand model: demand = piece + kerf, capacity = stock - trims + kerf
    const capacity = stockLen - trimHead - trimTail + kerf;
    if (capacity <= 0) throw new Error('定尺とトリムの関係が不正です');
    const demands = pieces.map((p, idx) => ({ id: idx + 1, piece: p, demand: p + kerf }))
      .sort((a, b) => b.demand - a.demand);

    const bins = []; // {remaining, cuts:[{piece}]}
    for (const it of demands) {
      let placed = false;
      for (const bin of bins) {
        if (bin.remaining >= it.demand) {
          bin.remaining -= it.demand;
          bin.cuts.push({ piece: it.piece });
          placed = true;
          break;
        }
      }
      if (!placed) {
        const newBin = { remaining: capacity - it.demand, cuts: [{ piece: it.piece }] };
        if (newBin.remaining < -1e-6) {
          throw new Error('内部計算エラー: 初期容量不足');
        }
        bins.push(newBin);
      }
    }

    // compute per bin details
    const resultBins = bins.map((b, i) => {
      const n = b.cuts.length;
      const totalPieces = b.cuts.reduce((s, c) => s + c.piece, 0);
      const usedKerf = Math.max(0, n - 1) * kerf;
      const used = trimHead + totalPieces + usedKerf + trimTail; // physical used on bar
      const leftover = stockLen - used;
      const util = (used / stockLen) * 100;
      return { index: i + 1, cuts: b.cuts.map((c) => c.piece), totalPieces, usedKerf, used, leftover, util };
    });

    const totals = {
      bars: resultBins.length,
      totalLeftover: resultBins.reduce((s, b) => s + b.leftover, 0),
      avgUtil: resultBins.reduce((s, b) => s + b.util, 0) / (resultBins.length || 1),
    };

    return { bins: resultBins, totals, capacity };
  }

  function renderPlan(state, plan) {
    const summary = document.getElementById('summary');
    const planDiv = document.getElementById('plan');
    summary.classList.remove('hidden');
    planDiv.classList.remove('hidden');

    const { stockLen, kerf, trimHead, trimTail } = state;
    const { bins, totals, capacity } = plan;

    summary.innerHTML = `
      <div class="row">
        <span class="pill">定尺: <span class="mono">${fmt(stockLen)} mm</span></span>
        <span class="pill">刃厚: <span class="mono">${kerf} mm</span></span>
        <span class="pill">トリム: <span class="mono">${trimHead}+${trimTail} mm</span></span>
        <span class="pill">初期容量: <span class="mono">${fmt(Math.round(capacity))} mm</span></span>
        <span class="pill good">必要本数: <b>${totals.bars}</b> 本</span>
        <span class="pill">端材合計: <span class="mono">${fmt(Math.round(totals.totalLeftover))} mm</span></span>
        <span class="pill">平均歩留: <span class="mono">${totals.avgUtil.toFixed(1)} %</span></span>
      </div>`;

    const rows = bins.map((b) => {
      const list = b.cuts.map((x) => fmt(x)).join(', ');
      return `
        <tr>
          <td>Bar ${b.index}</td>
          <td class="mono">${list}</td>
          <td class="right mono">${fmt(Math.round(b.totalPieces))}</td>
          <td class="right mono">${fmt(Math.round(b.usedKerf))}</td>
          <td class="right mono">${fmt(Math.round(b.used))}</td>
          <td class="right mono">${fmt(Math.round(b.leftover))}</td>
          <td class="right">${b.util.toFixed(1)}%</td>
        </tr>`;
    }).join('');

    planDiv.innerHTML = `
      <table>
        <thead>
          <tr>
            <th>バー</th>
            <th>切寸リスト (mm)</th>
            <th class="right">切寸合計</th>
            <th class="right">刃厚合計</th>
            <th class="right">使用長 (mm)</th>
            <th class="right">端材 (mm)</th>
            <th class="right">歩留</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  function exportCsv(plan) {
    const header = ['Bar', 'Pieces(mm)', 'SumPieces', 'SumKerf', 'Used', 'Leftover', 'Util(%)'];
    const lines = [header.join(',')];
    for (const b of plan.bins) {
      const row = [
        b.index,
        '"' + b.cuts.join(' ') + '"',
        b.totalPieces,
        b.usedKerf,
        Math.round(b.used),
        Math.round(b.leftover),
        b.util.toFixed(1),
      ];
      lines.push(row.join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'cutting_plan.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function readInputs() {
    const stockLen = parseFloat(el('stockLen').value);
    const kerf = parseFloat(el('kerf').value);
    const trimHead = parseFloat(el('trimHead').value);
    const trimTail = parseFloat(el('trimTail').value);
    const { items, warnings } = parseLines(el('pieces').value);

    return { stockLen, kerf, trimHead, trimTail, items, warnings };
  }

  let lastPlan = null;

  el('calc').addEventListener('click', () => {
    try {
      const { stockLen, kerf, trimHead, trimTail, items, warnings } = readInputs();
      if (!items.length) {
        alert('切寸が1件も読み取れませんでした');
        return;
      }
      if (warnings.length) {
        console.warn(warnings.join('\n'));
      }
      // First-Fit Decreasing
      const plan = firstFitDecreasing({ stockLen, kerf, trimHead, trimTail, pieces: items });
      renderPlan({ stockLen, kerf, trimHead, trimTail }, plan);
      lastPlan = plan;
      // persist inputs
      localStorage.setItem('kouzai_inputs', JSON.stringify({ stockLen, kerf, trimHead, trimTail, text: el('pieces').value }));
    } catch (e) {
      alert(e.message || String(e));
    }
  });

  el('exportCsv').addEventListener('click', () => {
    if (!lastPlan) {
      alert('先に計算してください');
      return;
    }
    exportCsv(lastPlan);
  });

  el('loadSample').addEventListener('click', () => {
    el('stockLen').value = 6000;
    el('kerf').value = 3;
    el('trimHead').value = 0;
    el('trimTail').value = 0;
    el('pieces').value = ['4000', '1000 x 2', '500', '345', '435'].join('\n');
  });

  // restore inputs
  try {
    const saved = JSON.parse(localStorage.getItem('kouzai_inputs') || 'null');
    if (saved) {
      el('stockLen').value = saved.stockLen ?? 6000;
      el('kerf').value = saved.kerf ?? 3;
      el('trimHead').value = saved.trimHead ?? 0;
      el('trimTail').value = saved.trimTail ?? 0;
      el('pieces').value = saved.text || '';
    }
  } catch {}
})();

