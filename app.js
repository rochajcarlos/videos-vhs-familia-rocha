(() => {
  'use strict';

  const SPREADSHEET_ID = '1MugJSEcTGr7aTMwrvGxmAuumb0sukQQ59I-L_7zs-fQ';
  const AUTO_REFRESH_MS = 30000;

  // Mapeamento de siglas para nomes amigáveis (edite ou adicione conforme necessário)
  const TEMA_LABELS = {
    FAM: 'Família',
    ESC: 'Escola',
  };

  const SUB_LABELS = {
    FAM: 'Família',
    ESP: 'Esportes',
    FES: 'Festas',
  };

  const elements = {
    searchInput: document.getElementById('searchInput'),
    clearSearchBtn: document.getElementById('clearSearchBtn'),
    temaFilter: document.getElementById('temaFilter'),
    subFilter: document.getElementById('subFilter'),
    clearFiltersBtn: document.getElementById('clearFiltersBtn'),
    resultsCount: document.getElementById('resultsCount'),
    tableBody: document.getElementById('tableBody'),
    refreshBtn: document.getElementById('refreshBtn'),
    autoRefreshToggle: document.getElementById('autoRefreshToggle'),
    statusDot: document.getElementById('statusDot'),
    statusText: document.getElementById('statusText'),
    errorBanner: document.getElementById('errorBanner'),
    sortButtons: Array.from(document.querySelectorAll('.sort-btn')),
    videoModal: document.getElementById('videoModal'),
    modalTitle: document.getElementById('modalTitle'),
    modalBadges: document.getElementById('modalBadges'),
    modalExternalLink: document.getElementById('modalExternalLink'),
    modalIframe: document.getElementById('modalIframe'),
    closeModalBtn: document.getElementById('closeModalBtn'),
  };

  function getTemaLabel(code) {
    if (!code) return '';
    return TEMA_LABELS[code.toUpperCase()] || code;
  }

  function getSubLabel(code) {
    if (!code) return '';
    return SUB_LABELS[code.toUpperCase()] || code;
  }

  let allRows = [];
  let sortState = { key: null, direction: 'asc' };
  let autoRefreshTimer = null;
  let isFetching = false;

  /**
   * Normalizes text for case-insensitive and accent-insensitive search.
   */
  function normalizeText(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  /**
   * Parses CSV text into a 2D array, handling quoted fields and escaped quotes.
   */
  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const next = text[i + 1];

      if (inQuotes) {
        if (char === '"' && next === '"') {
          field += '"';
          i++;
        } else if (char === '"') {
          inQuotes = false;
        } else {
          field += char;
        }
      } else if (char === '"') {
        inQuotes = true;
      } else if (char === ',') {
        row.push(field);
        field = '';
      } else if (char === '\r' && next === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (char === '\n' || char === '\r') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += char;
      }
    }

    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }

    return rows;
  }

  /**
   * Finds column indices dynamically by header name so adding/removing/reordering
   * other columns in the spreadsheet never breaks the page.
   */
  function mapRowsFromMatrix(matrix) {
    if (!matrix || matrix.length < 2) {
      return [];
    }

    const headers = matrix[0].map((h) => normalizeText(h));
    const idxTema = headers.indexOf('tema');
    const idxSub = headers.indexOf('sub');
    const idxAtividade = headers.indexOf('atividade');
    const idxUrlFinal = headers.indexOf('url final');

    if (idxTema === -1 || idxSub === -1 || idxAtividade === -1 || idxUrlFinal === -1) {
      throw new Error(
        'Não foi possível localizar todas as colunas esperadas (TEMA, SUB, ATIVIDADE, URL FINAL) na planilha.'
      );
    }

    const items = [];
    for (let i = 1; i < matrix.length; i++) {
      const cols = matrix[i];
      if (!cols || cols.every((c) => !String(c || '').trim())) {
        continue;
      }

      const tema = String(cols[idxTema] || '').trim();
      const sub = String(cols[idxSub] || '').trim();
      const atividade = String(cols[idxAtividade] || '').trim();
      const urlFinal = String(cols[idxUrlFinal] || '').trim();

      if (!tema && !sub && !atividade) {
        continue;
      }

      const temaLabel = getTemaLabel(tema);
      const subLabel = getSubLabel(sub);

      items.push({
        originalOrder: i,
        tema,
        temaLabel,
        sub,
        subLabel,
        atividade,
        urlFinal,
        searchBlob: normalizeText(`${tema} ${temaLabel} ${sub} ${subLabel} ${atividade}`),
      });
    }

    return items;
  }

  /**
   * Fetches spreadsheet data via GViz CSV endpoint.
   */
  async function fetchViaCsv() {
    const url = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:csv&_cb=${Date.now()}`;
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`Erro HTTP ${response.status} ao acessar a planilha.`);
    }
    const csvText = await response.text();
    const matrix = parseCSV(csvText);
    return mapRowsFromMatrix(matrix);
  }

  /**
   * JSONP fallback for environments where file:// origin blocks fetch() CORS.
   */
  function fetchViaJsonp() {
    return new Promise((resolve, reject) => {
      const callbackName = `__vhsSheetCallback_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const script = document.createElement('script');
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('Tempo esgotado ao carregar a planilha.'));
      }, 12000);

      function cleanup() {
        clearTimeout(timeout);
        delete window[callbackName];
        if (script.parentNode) {
          script.parentNode.removeChild(script);
        }
      }

      window[callbackName] = (payload) => {
        cleanup();
        try {
          if (!payload || payload.status === 'error' || !payload.table) {
            throw new Error('Resposta inválida da planilha Google.');
          }
          const cols = payload.table.cols || [];
          const headers = cols.map((c) => c.label || '');
          const matrix = [headers];
          for (const row of payload.table.rows || []) {
            matrix.push((row.c || []).map((cell) => (cell && cell.v != null ? String(cell.v) : '')));
          }
          resolve(mapRowsFromMatrix(matrix));
        } catch (err) {
          reject(err);
        }
      };

      script.onerror = () => {
        cleanup();
        reject(new Error('Falha ao carregar dados da planilha via script.'));
      };

      script.src = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:json;responseHandler:${callbackName}&_cb=${Date.now()}`;
      document.head.appendChild(script);
    });
  }

  function setStatus(state, text) {
    elements.statusDot.className = 'status-dot';
    if (state === 'ok') {
      elements.statusDot.classList.add('ok');
    } else if (state === 'error') {
      elements.statusDot.classList.add('error');
    }
    elements.statusText.textContent = text;
  }

  function showError(message) {
    elements.errorBanner.textContent = message;
    elements.errorBanner.classList.remove('hidden');
  }

  function hideError() {
    elements.errorBanner.textContent = '';
    elements.errorBanner.classList.add('hidden');
  }

  function populateSelectOptions(selectEl, values, defaultLabel, getLabel) {
    const previousValue = selectEl.value;
    const sorted = Array.from(new Set(values.filter(Boolean))).sort((a, b) =>
      getLabel(a).localeCompare(getLabel(b), 'pt-BR', { sensitivity: 'base' })
    );

    selectEl.innerHTML = '';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = defaultLabel;
    selectEl.appendChild(defaultOpt);

    for (const val of sorted) {
      const opt = document.createElement('option');
      opt.value = val;
      const label = getLabel(val);
      opt.textContent = label !== val ? `${label} (${val})` : val;
      selectEl.appendChild(opt);
    }

    if (previousValue && sorted.includes(previousValue)) {
      selectEl.value = previousValue;
    } else {
      selectEl.value = '';
    }
  }

  function parseYouTubeTimeToSeconds(tParam) {
    if (!tParam) return 0;
    const raw = String(tParam).trim().toLowerCase();
    if (/^\d+$/.test(raw)) return parseInt(raw, 10);
    const match = raw.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?/);
    if (!match) return 0;
    const h = parseInt(match[1] || '0', 10);
    const m = parseInt(match[2] || '0', 10);
    const s = parseInt(match[3] || '0', 10);
    return h * 3600 + m * 60 + s;
  }

  function getYouTubeEmbedUrl(rawUrl) {
    if (!rawUrl) return null;
    try {
      // Suporta casos como https://youtu.be/ID&t=28 normalizando o primeiro & para ?
      const normalized = rawUrl.includes('?') ? rawUrl : rawUrl.replace('&', '?');
      const parsed = new URL(normalized);
      let videoId = '';

      if (parsed.hostname.includes('youtu.be')) {
        videoId = parsed.pathname.replace(/^\//, '').split('/')[0];
      } else if (parsed.hostname.includes('youtube.com')) {
        if (parsed.pathname === '/watch') {
          videoId = parsed.searchParams.get('v') || '';
        } else if (parsed.pathname.startsWith('/embed/') || parsed.pathname.startsWith('/shorts/')) {
          videoId = parsed.pathname.split('/')[2] || '';
        }
      }

      if (!videoId) return null;
      const startSec = parseYouTubeTimeToSeconds(
        parsed.searchParams.get('t') || parsed.searchParams.get('start')
      );
      const embed = new URL(`https://www.youtube.com/embed/${videoId}`);
      embed.searchParams.set('autoplay', '1');
      embed.searchParams.set('rel', '0');
      if (startSec > 0) {
        embed.searchParams.set('start', String(startSec));
      }
      return embed.toString();
    } catch {
      return null;
    }
  }

  function openVideoModal(row) {
    const embedUrl = getYouTubeEmbedUrl(row.urlFinal);
    if (!embedUrl) {
      window.open(row.urlFinal, '_blank', 'noopener,noreferrer');
      return;
    }

    elements.modalTitle.textContent = row.atividade || 'Vídeo';
    elements.modalExternalLink.href = row.urlFinal;
    elements.modalBadges.innerHTML = '';

    if (row.tema) {
      const b1 = document.createElement('span');
      b1.className = 'badge badge-tema';
      b1.textContent = row.temaLabel;
      elements.modalBadges.appendChild(b1);
    }
    if (row.sub) {
      const b2 = document.createElement('span');
      b2.className = 'badge badge-sub';
      b2.textContent = row.subLabel;
      elements.modalBadges.appendChild(b2);
    }

    elements.modalIframe.src = embedUrl;
    elements.videoModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeVideoModal() {
    elements.videoModal.classList.add('hidden');
    elements.modalIframe.src = '';
    document.body.style.overflow = '';
  }

  function isSafeHttpUrl(url) {
    if (!url) return false;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function getFilteredAndSortedRows() {
    const query = normalizeText(elements.searchInput.value);
    const selectedTema = elements.temaFilter.value;
    const selectedSub = elements.subFilter.value;

    const filtered = allRows.filter((row) => {
      if (selectedTema && row.tema !== selectedTema) return false;
      if (selectedSub && row.sub !== selectedSub) return false;
      if (query && !row.searchBlob.includes(query)) return false;
      return true;
    });

    if (sortState.key) {
      const dir = sortState.direction === 'asc' ? 1 : -1;
      const sortField =
        sortState.key === 'tema'
          ? 'temaLabel'
          : sortState.key === 'sub'
          ? 'subLabel'
          : sortState.key;
      filtered.sort((a, b) => {
        const cmp = a[sortField].localeCompare(b[sortField], 'pt-BR', {
          sensitivity: 'base',
        });
        return cmp !== 0 ? cmp * dir : a.originalOrder - b.originalOrder;
      });
    }

    return filtered;
  }

  function createPlayIcon() {
    const span = document.createElement('span');
    span.className = 'yt-badge';
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML =
      '<svg viewBox="0 0 24 24"><polygon points="6,4 20,12 6,20"></polygon></svg>';
    return span;
  }

  function renderTable() {
    const rows = getFilteredAndSortedRows();
    const hasActiveFilters =
      Boolean(elements.searchInput.value.trim()) ||
      Boolean(elements.temaFilter.value) ||
      Boolean(elements.subFilter.value);

    elements.clearSearchBtn.classList.toggle('hidden', !elements.searchInput.value);
    elements.clearFiltersBtn.classList.toggle('hidden', !hasActiveFilters);

    elements.resultsCount.textContent =
      rows.length === allRows.length
        ? `${allRows.length} vídeo${allRows.length === 1 ? '' : 's'}`
        : `Mostrando ${rows.length} de ${allRows.length} vídeo${allRows.length === 1 ? '' : 's'}`;

    elements.tableBody.innerHTML = '';

    if (rows.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 3;
      td.className = 'empty-cell';
      td.textContent =
        allRows.length === 0
          ? 'Nenhum vídeo encontrado na planilha.'
          : 'Nenhum vídeo corresponde à busca ou aos filtros selecionados.';
      tr.appendChild(td);
      elements.tableBody.appendChild(tr);
      return;
    }

    const fragment = document.createDocumentFragment();

    for (const row of rows) {
      const tr = document.createElement('tr');

      const tdTema = document.createElement('td');
      const temaBadge = document.createElement('span');
      temaBadge.className = 'badge badge-tema';
      temaBadge.textContent = row.temaLabel || '—';
      if (row.tema && row.temaLabel !== row.tema) {
        temaBadge.title = `Sigla na planilha: ${row.tema}`;
      }
      tdTema.appendChild(temaBadge);

      const tdSub = document.createElement('td');
      const subBadge = document.createElement('span');
      subBadge.className = 'badge badge-sub';
      subBadge.textContent = row.subLabel || '—';
      if (row.sub && row.subLabel !== row.sub) {
        subBadge.title = `Sigla na planilha: ${row.sub}`;
      }
      tdSub.appendChild(subBadge);

      const tdAtividade = document.createElement('td');
      if (isSafeHttpUrl(row.urlFinal)) {
        const cellWrap = document.createElement('div');
        cellWrap.className = 'activity-cell';

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'activity-link';
        playBtn.title = 'Assistir na janela da página';
        playBtn.appendChild(createPlayIcon());
        const textSpan = document.createElement('span');
        textSpan.textContent = row.atividade || 'Assistir vídeo';
        playBtn.appendChild(textSpan);
        playBtn.addEventListener('click', () => openVideoModal(row));

        const extLink = document.createElement('a');
        extLink.className = 'external-link-btn';
        extLink.href = row.urlFinal;
        extLink.target = '_blank';
        extLink.rel = 'noopener noreferrer';
        extLink.title = 'Abrir diretamente no YouTube';
        extLink.setAttribute('aria-label', `Abrir ${row.atividade} no YouTube`);
        extLink.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>';

        cellWrap.appendChild(playBtn);
        cellWrap.appendChild(extLink);
        tdAtividade.appendChild(cellWrap);
      } else {
        const span = document.createElement('span');
        span.className = 'activity-nolink';
        span.textContent = row.atividade || '—';
        tdAtividade.appendChild(span);
      }

      tr.appendChild(tdTema);
      tr.appendChild(tdSub);
      tr.appendChild(tdAtividade);
      fragment.appendChild(tr);
    }

    elements.tableBody.appendChild(fragment);
  }

  function updateSortButtons() {
    for (const btn of elements.sortButtons) {
      btn.classList.remove('asc', 'desc');
      if (btn.dataset.sort === sortState.key) {
        btn.classList.add(sortState.direction);
      }
    }
  }

  async function loadSpreadsheet({ silent = false } = {}) {
    if (isFetching) return;
    isFetching = true;
    elements.refreshBtn.classList.add('loading');

    if (!silent) {
      setStatus('loading', 'Atualizando planilha...');
    }

    try {
      let rows;
      try {
        rows = await fetchViaCsv();
      } catch {
        rows = await fetchViaJsonp();
      }

      allRows = rows;
      populateSelectOptions(
        elements.temaFilter,
        allRows.map((r) => r.tema),
        'Todos os temas',
        getTemaLabel
      );
      populateSelectOptions(
        elements.subFilter,
        allRows.map((r) => r.sub),
        'Todos os subs',
        getSubLabel
      );

      hideError();
      renderTable();

      const now = new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setStatus('ok', `Sincronizado às ${now}`);
    } catch (err) {
      setStatus('error', 'Erro ao sincronizar');
      showError(
        `Não foi possível carregar os dados da planilha. Verifique se a planilha continua pública para leitura. (${err.message})`
      );
      if (allRows.length === 0) {
        elements.tableBody.innerHTML =
          '<tr><td colspan="3" class="empty-cell">Não foi possível carregar os vídeos.</td></tr>';
      }
    } finally {
      isFetching = false;
      elements.refreshBtn.classList.remove('loading');
    }
  }

  function setupAutoRefresh() {
    if (autoRefreshTimer) {
      clearInterval(autoRefreshTimer);
      autoRefreshTimer = null;
    }

    if (elements.autoRefreshToggle.checked) {
      autoRefreshTimer = setInterval(() => {
        if (!document.hidden) {
          loadSpreadsheet({ silent: true });
        }
      }, AUTO_REFRESH_MS);
    }
  }

  // Event listeners
  elements.searchInput.addEventListener('input', renderTable);
  elements.temaFilter.addEventListener('change', renderTable);
  elements.subFilter.addEventListener('change', renderTable);

  elements.clearSearchBtn.addEventListener('click', () => {
    elements.searchInput.value = '';
    elements.searchInput.focus();
    renderTable();
  });

  elements.clearFiltersBtn.addEventListener('click', () => {
    elements.searchInput.value = '';
    elements.temaFilter.value = '';
    elements.subFilter.value = '';
    renderTable();
  });

  elements.refreshBtn.addEventListener('click', () => loadSpreadsheet());
  elements.autoRefreshToggle.addEventListener('change', setupAutoRefresh);

  elements.sortButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.sort;
      if (sortState.key === key) {
        if (sortState.direction === 'asc') {
          sortState.direction = 'desc';
        } else {
          sortState.key = null;
          sortState.direction = 'asc';
        }
      } else {
        sortState.key = key;
        sortState.direction = 'asc';
      }
      updateSortButtons();
      renderTable();
    });
  });

  elements.closeModalBtn.addEventListener('click', closeVideoModal);
  elements.videoModal.addEventListener('click', (e) => {
    if (e.target === elements.videoModal) {
      closeVideoModal();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !elements.videoModal.classList.contains('hidden')) {
      closeVideoModal();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && elements.autoRefreshToggle.checked) {
      loadSpreadsheet({ silent: true });
    }
  });

  // Initial load
  loadSpreadsheet();
  setupAutoRefresh();
})();
