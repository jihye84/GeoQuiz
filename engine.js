/* ============================================
   대한민국 시군구 지도 퀴즈 - Main Application
   Optimized for interactive whiteboards (전자칠판)
   - No right-click context menu
   - Single-touch only (multi-touch ignored)
   - Large touch targets
   ============================================ */

// Removed hardcoded PROVINCES and MAP_CONFIG

// Colorful palette for individual municipalities
const REGION_COLORS = [
    '#f87171', '#f97316', '#fbbf24', '#a3e635', '#4ade80',
    '#34d399', '#2dd4bf', '#22d3ee', '#38bdf8', '#818cf8',
    '#a78bfa', '#e879f9', '#f472b6', '#fb7185', '#fdba74',
    '#fcd34d', '#bef264', '#86efac', '#6ee7b7', '#5eead4',
    '#67e8f9', '#7dd3fc', '#93c5fd', '#a5b4fc', '#c4b5fd',
    '#f0abfc', '#f9a8d4', '#fca5a5', '#fed7aa', '#d9f99d',
];

// ========== Application State ==========
const state = {
    // GeoJSON data
    municipalitiesGeo: null,
    provincesGeo: null,
    provincesMesh: null,

    // D3 objects
    projection: null,
    path: null,
    svg: null,
    zoom: null,

    // Quiz state
    currentProvince: null,
    currentRegions: [],
    selectedCapsule: null,
    matched: new Set(),
    completedProvinces: new Set(),
    isNationwideMode: false,
    isShowingInfo: false,
    startTime: null,
    timerInterval: null,

    // Drag state (single pointer tracking)
    activePointerId: null,
    dragState: {
        isDragging: false,
        startX: 0,
        startY: 0,
        capsule: null,
        code: null,
        ghostEl: null,
    },
};

// ========== Audio (Web Audio API) ==========

let audioCtx = null;

function getAudioCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
}

function playCorrectSound() {
    try {
        const ctx = getAudioCtx();
        const now = ctx.currentTime;

        // Two-note ascending chime: C5 → E5
        [523.25, 659.25].forEach((freq, i) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.18, now + i * 0.12);
            gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.3);
            osc.connect(gain).connect(ctx.destination);
            osc.start(now + i * 0.12);
            osc.stop(now + i * 0.12 + 0.35);
        });
    } catch (e) { /* audio not supported */ }
}

function playIncorrectSound() {
    try {
        const ctx = getAudioCtx();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.value = 200;
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.connect(gain).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.3);
    } catch (e) { /* audio not supported */ }
}

// ========== Initialization ==========

document.addEventListener('DOMContentLoaded', init);

function init() {
    preventDefaultBehaviors();
    
    // Setup country selector listeners
    document.querySelectorAll('.country-card').forEach(card => {
        card.addEventListener('click', () => {
            document.getElementById('country-selector').classList.add('hidden');
            loadCountry(card.dataset.country);
        });
    });
    
    document.getElementById('country-change-btn').addEventListener('click', () => {
        document.getElementById('country-selector').classList.remove('hidden');
        document.getElementById('view-results-btn').classList.add('hidden');
        document.getElementById('completion-modal').classList.add('hidden');
    });
    
    setupEventListeners();
}

// ========== Touch & Right-Click Prevention ==========

function preventDefaultBehaviors() {
    // Prevent right-click context menu everywhere
    document.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        return false;
    }, true);

    // Prevent multi-touch: only allow the first touch point
    document.addEventListener('touchstart', (e) => {
        if (e.touches.length > 1) {
            e.preventDefault();
        }
    }, { passive: false });

    // Prevent pinch-to-zoom and other multi-touch gestures
    document.addEventListener('touchmove', (e) => {
        if (e.touches.length > 1) {
            e.preventDefault();
        }
    }, { passive: false });

    // Prevent double-tap zoom
    let lastTouchEnd = 0;
    document.addEventListener('touchend', (e) => {
        const now = Date.now();
        if (now - lastTouchEnd < 300) {
            e.preventDefault();
        }
        lastTouchEnd = now;
    }, { passive: false });

    // Prevent drag on images and links (browser default)
    document.addEventListener('dragstart', (e) => {
        if (e.target.tagName !== 'DIV') {
            e.preventDefault();
        }
    });

    // Prevent text selection on everything
    document.addEventListener('selectstart', (e) => {
        e.preventDefault();
    });
}

// ========== Data Loading ==========

async function loadCountry(countryId) {
    document.getElementById('loading-overlay').classList.remove('hidden');
    
    try {
        // Load config
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const cacheBuster = Date.now();
            script.src = `countries/${countryId}/config.js?v=${cacheBuster}`;
            script.onload = resolve;
            script.onerror = reject;
            document.head.appendChild(script);
        });
        
        if (COUNTRY_CONFIG.modes && COUNTRY_CONFIG.modes.length > 0) {
            state.currentModeId = COUNTRY_CONFIG.modes[0].id;
            applyModeConfig(state.currentModeId);
        }

        await loadCountryData();
        
    } catch (e) {
        console.error('Failed to load country', e);
        alert('국가 데이터를 불러오는데 실패했습니다.');
        document.getElementById('country-selector').classList.remove('hidden');
    } finally {
        document.getElementById('loading-overlay').classList.add('hidden');
        updateEmptyHint();
    }
}

function applyModeConfig(modeId) {
    const mode = COUNTRY_CONFIG.modes.find(m => m.id === modeId);
    if (!mode) return;
    Object.assign(COUNTRY_CONFIG, mode);
}

async function loadCountryData() {
    document.getElementById('loading-overlay').classList.remove('hidden');
    try {
        // Clear previous state data
        state.municipalitiesGeo = null;
        state.baseGeo = null;
        state.provincesGeo = null;
        const cacheBuster = Date.now();
        const regionsRes = await fetch(COUNTRY_CONFIG.dataFiles.regions + '?v=' + cacheBuster);
        const regionsData = await regionsRes.json();
        
        if (COUNTRY_CONFIG.topoConfig && COUNTRY_CONFIG.topoConfig.regions) {
            state.municipalitiesGeo = topojson.feature(regionsData, regionsData.objects[COUNTRY_CONFIG.topoConfig.regions.objectName]);
        } else {
            state.municipalitiesGeo = regionsData;
        }

        if (COUNTRY_CONFIG.hierarchy && COUNTRY_CONFIG.hierarchy.filter) {
            state.municipalitiesGeo.features = state.municipalitiesGeo.features.filter(COUNTRY_CONFIG.hierarchy.filter);
        }

        if (COUNTRY_CONFIG.dataFiles.baseRegions) {
            const baseRes = await fetch(COUNTRY_CONFIG.dataFiles.baseRegions + '?v=' + cacheBuster);
            const baseData = await baseRes.json();
            if (COUNTRY_CONFIG.topoConfig && COUNTRY_CONFIG.topoConfig.baseRegions) {
                state.baseGeo = topojson.feature(baseData, baseData.objects[COUNTRY_CONFIG.topoConfig.baseRegions.objectName]);
            } else {
                state.baseGeo = baseData;
            }
        }
        
        if (COUNTRY_CONFIG.hierarchy.hasProvinces && COUNTRY_CONFIG.dataFiles.provinces) {
            const provRes = await fetch(COUNTRY_CONFIG.dataFiles.provinces);
            const provData = await provRes.json();
            
            if (COUNTRY_CONFIG.topoConfig && COUNTRY_CONFIG.topoConfig.provinces) {
                state.provincesGeo = topojson.feature(provData, provData.objects[COUNTRY_CONFIG.topoConfig.provinces.objectName]);
                state.provincesMesh = topojson.mesh(provData, provData.objects[COUNTRY_CONFIG.topoConfig.provinces.objectName], (a, b) => a !== b);
                state.provincesOuterMesh = topojson.mesh(provData, provData.objects[COUNTRY_CONFIG.topoConfig.provinces.objectName], (a, b) => a === b);
            } else {
                state.provincesGeo = provData;
                state.provincesMesh = null;
                state.provincesOuterMesh = null;
            }
        } else {
            state.provincesGeo = null;
            state.provincesMesh = null;
            state.provincesOuterMesh = null;
        }
        
        // Load representative photos (REGION_IMAGES)
        window.REGION_IMAGES = undefined;
        if (COUNTRY_CONFIG.dataFiles.images) {
            await new Promise((resolve) => {
                const script = document.createElement('script');
                script.src = COUNTRY_CONFIG.dataFiles.images + '?v=' + Date.now();
                script.onload = resolve;
                script.onerror = resolve; // 사진 없이도 계속
                document.head.appendChild(script);
            });
        }

        // Load descriptions
        if (COUNTRY_CONFIG.dataFiles.descriptions) {
            await new Promise((resolve) => {
                const script = document.createElement('script');
                const cacheBuster = Date.now();
                script.src = COUNTRY_CONFIG.dataFiles.descriptions + '?v=' + cacheBuster;
                script.onload = resolve;
                script.onerror = resolve; // Continue even if missing
                document.head.appendChild(script);
            });
        }
        
        // Setup UI
        document.getElementById('sidebar-title').textContent = COUNTRY_CONFIG.labels.sidebarTitle;
        document.getElementById('current-province-name').textContent = '선택하세요';
        
        applyInsets();
        setupSVG();
        renderFullMap();
        renderProvinceButtons();
        
        // Reset state
        state.matched = new Set();
        state.matchedColors = {};
        state.currentRegions = [];
        state.selectedCapsule = null;
        state.isNationwideMode = false;
        state.currentProvince = null;
        clearTimer();
        document.getElementById('capsules-container').innerHTML = '';
        document.getElementById('capsules-instruction').classList.add('hidden');
        document.getElementById('score-text').textContent = '0 / 0';
        document.getElementById('timer-text').textContent = '00:00';
        
        // Ensure UI elements are reset
        document.getElementById('country-selector').classList.add('hidden');
        document.getElementById('completion-modal').classList.add('hidden');
        document.getElementById('view-results-btn').classList.add('hidden');
        
        // Open sidebar on large screens
        if (window.innerWidth > 900 && (COUNTRY_CONFIG.hierarchy.hasProvinces || COUNTRY_CONFIG.modes)) {
            document.getElementById('province-sidebar').classList.add('open');
        }
        
    } catch (e) {
        console.error('Failed to load country data', e);
        alert('모드 데이터를 불러오는데 실패했습니다.');
    } finally {
        document.getElementById('loading-overlay').classList.add('hidden');
        updateEmptyHint();
    }
}

// ========== SVG Setup ==========

// 지도 틀을 화면(지도 칸)의 가로세로 비율에 맞춘다 — 휴대폰 세로 화면에서도 꽉 차게
function computeMapDims() {
    if (!COUNTRY_CONFIG.baseMapConfig) COUNTRY_CONFIG.baseMapConfig = { ...COUNTRY_CONFIG.mapConfig };
    const box = document.getElementById('map-container').getBoundingClientRect();
    if (box.width < 50 || box.height < 50) return { ...COUNTRY_CONFIG.baseMapConfig };
    const width = 800;
    const height = Math.round(Math.max(360, Math.min(1800, width * box.height / box.width)));
    return { width, height };
}

// 지도 1단위가 화면에서 몇 픽셀인지 (preserveAspectRatio = meet)
function unitsPerPixel() {
    const svgEl = document.getElementById('map-svg');
    const { width, height } = COUNTRY_CONFIG.mapConfig;
    const r = svgEl.getBoundingClientRect();
    if (!r.width || !r.height) return 1;
    return 1 / Math.min(r.width / width, r.height / height);
}

function isTouchScreen() {
    return window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
}

// 도시 점과 이름 글자를 확대 정도와 상관없이 늘 같은 화면 크기로 유지
function applyScreenSizes(k) {
    if (!state.svg) return;
    if (k == null) k = d3.zoomTransform(state.svg.node()).k;
    const upp = unitsPerPixel();
    const svgW = document.getElementById('map-svg').getBoundingClientRect().width || 800;
    const pointPx = isTouchScreen() ? 8 : 7;
    const labelPx = Math.min(22, Math.max(13, svgW / 45));
    d3.selectAll('circle.point-marker').attr('r', pointPx * upp / k);
    document.querySelectorAll('.map-label').forEach(el => {
        el.style.fontSize = (labelPx * upp / k) + 'px';
    });
    document.querySelectorAll('.inset-label').forEach(el => {
        el.style.fontSize = (11 * upp / k) + 'px';
    });
}

function setupSVG() {
    COUNTRY_CONFIG.mapConfig = computeMapDims();
    const { width, height } = COUNTRY_CONFIG.mapConfig;
    // 확대·축소 범위: 전체 지도의 0.7배 ~ 12배 (지역을 고르면 그 지역 기준으로 다시 정함)
    const minZoom = 0.7, maxZoom = 12;

    // Reset previous SVG contents
    d3.select('#map-svg').selectAll('g#map-group > g > *').remove();

    if (COUNTRY_CONFIG.projection === 'mercator') {
        state.projection = d3.geoMercator()
            .fitExtent([[width * 0.02, height * 0.02], [width * 0.98, height * 0.98]], state.baseGeo || state.municipalitiesGeo);
    } else if (COUNTRY_CONFIG.projection === 'albersUsa') {
        state.projection = d3.geoAlbersUsa()
            .fitExtent([[width * 0.02, height * 0.02], [width * 0.98, height * 0.98]], state.baseGeo || state.municipalitiesGeo);
    } else if (COUNTRY_CONFIG.projection === 'identity') {
        state.projection = d3.geoIdentity()
            .reflectY(false)
            .fitExtent([[width * 0.02, height * 0.02], [width * 0.98, height * 0.98]], state.baseGeo || state.municipalitiesGeo);
    } else {
        // Pre-projected (like us-atlas) without scaling
        state.projection = null;
    }

    if (state.projection) {
        state.path = d3.geoPath().projection(state.projection);
    } else {
        state.path = d3.geoPath();
    }

    state.svg = d3.select('#map-svg')
        .attr('viewBox', `0 0 ${width} ${height}`)
        .attr('preserveAspectRatio', 'xMidYMid meet');

    // Remove old zoom listener before creating new one
    state.svg.on('.zoom', null);

    // D3 zoom - interactive: single-touch pan, wheel zoom
    // Blocks multi-touch (pinch) and right-click
    state.zoom = d3.zoom()
        .scaleExtent([minZoom, maxZoom])
        // 지도를 화면 밖으로 완전히 밀어내지 못하게
        .translateExtent([[-width * 0.3, -height * 0.3], [width * 1.3, height * 1.3]])
        .filter((event) => {
            // Block right-click
            if (event.button && event.button !== 0) return false;
            // 이름표를 끌고 있는 동안에는 지도를 움직이지 않음
            if (state.dragState && state.dragState.isDragging) return false;
            // 두 손가락 벌리기·오므리기(핀치)로 확대·축소 허용
            // Block double-click zoom (to avoid accidental zoom)
            if (event.type === 'dblclick') return false;
            // Allow everything else: mouse drag, single-touch drag, wheel
            return true;
        })
        .on('start', () => {
            document.getElementById('map-svg').classList.add('panning');
        })
        .on('zoom', (event) => {
            d3.select('#map-group').attr('transform', event.transform);
            // Keep points and labels at a fixed on-screen size
            applyScreenSizes(event.transform.k);
        })
        .on('end', () => {
            document.getElementById('map-svg').classList.remove('panning');
        });

    state.svg.call(state.zoom);

    // Only disable double-click zoom
    state.svg.on('dblclick.zoom', null);

    drawInsetFrames();
}

// ========== 떨어진 섬을 옮겨 그리기 (예: 스페인 카나리아 제도) ==========
// COUNTRY_CONFIG.insets = [{ label, shift: [경도, 위도], test: (feature) => true/false }]
function shiftCoords(c, dx, dy) {
    return typeof c[0] === 'number' ? [c[0] + dx, c[1] + dy] : c.map(x => shiftCoords(x, dx, dy));
}

function applyInsets() {
    const insets = COUNTRY_CONFIG.insets;
    if (!insets) return;
    [state.baseGeo, state.municipalitiesGeo].forEach(fc => {
        if (!fc || !fc.features) return;
        fc.features.forEach(f => {
            if (f.__inset || !f.geometry) return;
            const ins = insets.find(i => i.test(f));
            if (!ins) return;
            f.geometry = { ...f.geometry, coordinates: shiftCoords(f.geometry.coordinates, ins.shift[0], ins.shift[1]) };
            f.__inset = ins;
        });
    });
}

function drawInsetFrames() {
    const group = d3.select('#map-group');
    group.select('#inset-layer').remove();
    const insets = COUNTRY_CONFIG.insets;
    if (!insets || !state.path) return;
    const layer = group.insert('g', ':first-child').attr('id', 'inset-layer');
    state.insetBoxes = [];
    insets.forEach(ins => {
        const feats = [state.baseGeo, state.municipalitiesGeo]
            .filter(fc => fc && fc.features)
            .flatMap(fc => fc.features.filter(f => f.__inset === ins));
        if (!feats.length) return;
        const [[x0, y0], [x1, y1]] = state.path.bounds({ type: 'FeatureCollection', features: feats });
        const pad = Math.max(8, (x1 - x0) * 0.08);
        state.insetBoxes.push({ ins, box: [[x0 - pad, y0 - pad * 2.2], [x1 + pad, y1 + pad]] });
        layer.append('rect')
            .attr('class', 'inset-frame')
            .attr('x', x0 - pad).attr('y', y0 - pad * 2.2)
            .attr('width', x1 - x0 + pad * 2).attr('height', y1 - y0 + pad * 3.2)
            .attr('rx', 6);
        layer.append('text')
            .attr('class', 'inset-label')
            .attr('x', x0 - pad + 4).attr('y', y0 - pad * 2.2 + 4)
            .attr('dominant-baseline', 'hanging')
            .text(ins.label);
    });
}

// ========== Helpers ==========

function isMapPath(el) {
    return el && (
        el.classList.contains('municipality-path') ||
        el.classList.contains('province-fill-path')
    );
}

// ========== Map Rendering ==========

function renderFullMap() {
    const muniLayer = d3.select('#municipalities-layer');
    const provFillLayer = d3.select('#provinces-fill-layer');
    const provLayer = d3.select('#provinces-layer');

    // Clear layers
    muniLayer.selectAll('*').remove();
    provFillLayer.selectAll('*').remove();
    provLayer.selectAll('*').remove();

    const nameField = COUNTRY_CONFIG.hierarchy.regionNameField;
    const codeField = COUNTRY_CONFIG.hierarchy.regionCodeField;

    // Draw base regions if available
    if (state.baseGeo) {
        muniLayer.selectAll('path.base-path')
            .data(state.baseGeo.features)
            .enter()
            .append('path')
            .attr('class', 'base-path')
            .attr('d', state.path)
            .style('fill', 'rgba(40, 50, 70, 0.35)')
            .style('stroke', 'rgba(148, 163, 184, 0.12)')
            .style('stroke-width', '0.5px');
    }

    // Draw municipality boundaries (Polygons)
    const polys = state.municipalitiesGeo.features.filter(f => f.geometry.type !== 'Point');
    if (polys.length > 0) {
        muniLayer.selectAll('path.municipality-path')
            .data(polys)
            .enter()
            .append('path')
            .attr('class', 'municipality-path')
            .attr('d', state.path)
            .attr('data-code', d => d.properties[codeField])
            .attr('data-name', d => d.properties[nameField]);
    }

    // Draw municipality points (Points)
    const points = state.municipalitiesGeo.features.filter(f => f.geometry.type === 'Point');
    if (points.length > 0) {
        muniLayer.selectAll('circle.municipality-path')
            .data(points)
            .enter()
            .append('circle')
            .attr('class', 'municipality-path point-marker')
            .attr('cx', d => {
                const p = state.projection(d.geometry.coordinates);
                return p ? p[0] : 0;
            })
            .attr('cy', d => {
                const p = state.projection(d.geometry.coordinates);
                return p ? p[1] : 0;
            })
            .style('display', d => state.projection(d.geometry.coordinates) ? null : 'none')
            .attr('r', 6)
            .attr('data-code', d => d.properties[codeField])
            .attr('data-name', d => d.properties[nameField]);
        applyScreenSizes(1);
    }

    if (COUNTRY_CONFIG.hierarchy.hasProvinces && state.provincesGeo) {
        // Draw individual province fill polygons (for 전국 quiz, hidden by default)
        provFillLayer.selectAll('path')
            .data(state.provincesGeo.features)
            .enter()
            .append('path')
            .attr('class', 'province-fill-path')
            .attr('d', state.path)
            .attr('data-code', d => d.properties[codeField])
            .attr('data-name', d => d.properties[nameField]);

        d3.select('#provinces-fill-layer').style('display', 'none');

        if (state.provincesMesh) {
            // Draw province internal boundaries (solid, thicker)
            provLayer.append('path')
                .datum(state.provincesMesh)
                .attr('class', 'province-mesh')
                .attr('d', state.path);
        }
        if (state.provincesOuterMesh) {
            // Draw outer boundary
            provLayer.append('path')
                .datum(state.provincesOuterMesh)
                .attr('class', 'province-mesh')
                .attr('d', state.path)
                .style('stroke-width', '2px');
        }
    }
}

// ========== Province & Mode Sidebar ==========

function switchMode(modeId) {
    state.currentModeId = modeId;
    applyModeConfig(modeId);
    loadCountryData(); // Reloads data and updates UI
}

function renderProvinceButtons() {
    const list = document.getElementById('province-list');
    list.innerHTML = '';
    
    // 1. Render Game Modes if available
    if (COUNTRY_CONFIG.modes && COUNTRY_CONFIG.modes.length > 0) {
        COUNTRY_CONFIG.modes.forEach(mode => {
            const btn = document.createElement('button');
            btn.className = 'province-btn mode-btn';
            if (state.currentModeId === mode.id) btn.classList.add('active');
            
            btn.innerHTML = `
                <span class="province-color" style="background: #4b5563"></span>
                <span class="province-name">${mode.label}</span>
            `;
            
            btn.addEventListener('pointerdown', (e) => e.preventDefault());
            btn.addEventListener('click', () => {
                if (state.currentModeId !== mode.id) {
                    switchMode(mode.id);
                }
            });
            list.appendChild(btn);
        });
        
        // Divider
        if (COUNTRY_CONFIG.hierarchy.hasProvinces) {
            const divider = document.createElement('div');
            divider.className = 'sidebar-divider';
            list.appendChild(divider);
        }
    }

    // 2. Render Provinces if available
    if (COUNTRY_CONFIG.hierarchy.hasProvinces && COUNTRY_CONFIG.provinces) {
        // Add "전국" button at the top
        const allBtn = document.createElement('button');
        allBtn.className = 'province-btn nationwide-btn';
        allBtn.dataset.code = 'ALL';
        allBtn.innerHTML = `
            <span class="province-color"></span>
            <span class="province-name">${COUNTRY_CONFIG.emoji} ${COUNTRY_CONFIG.labels.nationwideLabel}</span>
            <span class="province-count" id="prov-count-ALL">0/${COUNTRY_CONFIG.provinces.length}</span>
        `;
        allBtn.addEventListener('pointerdown', (e) => e.preventDefault());
        allBtn.addEventListener('click', () => selectProvince('ALL'));
        list.appendChild(allBtn);

        // Divider
        const divider = document.createElement('div');
        divider.className = 'sidebar-divider';
        list.appendChild(divider);

        // Individual province buttons
        COUNTRY_CONFIG.provinces.forEach((prov) => {
            const btn = document.createElement('button');
            btn.className = 'province-btn';
            btn.dataset.code = prov.code;

            const count = state.municipalitiesGeo.features.filter(
                f => f.properties[COUNTRY_CONFIG.hierarchy.regionCodeField].startsWith(prov.code)
            ).length;

            btn.innerHTML = `
                <span class="province-color" style="background: ${prov.color}; color: ${prov.color};"></span>
                <span class="province-name">${prov.short || prov.name}</span>
                <span class="province-count" id="prov-count-${prov.code}">0/${count}</span>
            `;

            btn.addEventListener('pointerdown', (e) => e.preventDefault());
            btn.addEventListener('click', () => selectProvince(prov.code));

            list.appendChild(btn);
        });
    } else {
        // Flat hierarchy (e.g. USA, UK, Germany) - no sidebar buttons needed for sub-regions.
        // If there are modes, the mode buttons already act as the sidebar content.
        // If there are NO modes, we render a single "Start" button so the sidebar isn't empty.
        if (!COUNTRY_CONFIG.modes || COUNTRY_CONFIG.modes.length === 0) {
            const startBtn = document.createElement('button');
            startBtn.className = 'province-btn nationwide-btn active';
            startBtn.dataset.code = 'ALL';
            startBtn.innerHTML = `
                <span class="province-color"></span>
                <span class="province-name">${COUNTRY_CONFIG.emoji} ${COUNTRY_CONFIG.labels.sidebarTitle}</span>
                <span class="province-count" id="prov-count-ALL">0/${state.municipalitiesGeo.features.length}</span>
            `;
            startBtn.addEventListener('pointerdown', (e) => e.preventDefault());
            startBtn.addEventListener('click', () => selectProvince('ALL'));
            list.appendChild(startBtn);
        }
        
        // Auto-start flat quiz
        setTimeout(() => selectProvince('ALL'), 100);
    }
}

// ========== Event Listeners ==========

function setupEventListeners() {
    // Sidebar toggle
    document.getElementById('sidebar-toggle').addEventListener('click', () => {
        const sidebar = document.getElementById('province-sidebar');
        sidebar.classList.toggle('open');
        updateEmptyHint();
    });

    document.getElementById('sidebar-close').addEventListener('click', () => {
        document.getElementById('province-sidebar').classList.remove('open');
        updateEmptyHint();
    });

    document.getElementById('sidebar-overlay').addEventListener('click', () => {
        document.getElementById('province-sidebar').classList.remove('open');
        updateEmptyHint();
    });

    document.getElementById('empty-hint-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        document.getElementById('province-sidebar').classList.add('open');
        updateEmptyHint();
    });

    // 서랍 안에서 문제를 고르면 안내를 숨김
    document.getElementById('province-list').addEventListener('click', () => setTimeout(updateEmptyHint, 0));

    // Completion modal
    document.getElementById('retry-btn').addEventListener('click', () => {
        document.getElementById('completion-modal').classList.add('hidden');
        selectProvince(state.currentProvince);
    });

    document.getElementById('next-province-btn').addEventListener('click', () => {
        document.getElementById('completion-modal').classList.add('hidden');
        
        if (COUNTRY_CONFIG.hierarchy.hasProvinces && COUNTRY_CONFIG.provinces) {
            if (state.currentProvince === 'ALL') {
                selectProvince(COUNTRY_CONFIG.provinces[0].code);
            } else {
                const idx = COUNTRY_CONFIG.provinces.findIndex(p => p.code === state.currentProvince);
                const nextIdx = (idx + 1) % COUNTRY_CONFIG.provinces.length;
                selectProvince(COUNTRY_CONFIG.provinces[nextIdx].code);
            }
        } else {
            // No provinces, just retry
            selectProvince('ALL');
        }
    });

    // View Results floating button
    document.getElementById('view-results-btn').addEventListener('click', () => {
        document.getElementById('view-results-btn').classList.add('hidden');
        handleCompletion();
    });

    // ===== Zoom controls =====
    document.getElementById('zoom-in-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        state.svg.transition().duration(300).ease(d3.easeCubicOut)
            .call(state.zoom.scaleBy, 1.6);
    });

    document.getElementById('zoom-out-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        state.svg.transition().duration(300).ease(d3.easeCubicOut)
            .call(state.zoom.scaleBy, 1 / 1.6);
    });

    setupFullscreen();

    document.getElementById('zoom-reset-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        resetZoomView();
    });

    // Map click handler (delegated to SVG - works for both path types)
    d3.select('#map-svg').on('click', function (event) {
        let target = event.target;
        if (!(target.classList && target.classList.contains('point-marker'))) {
            const near = findNearbyPoint(event.clientX, event.clientY);
            if (near) target = near;
        }
        if (isMapPath(target) && target.dataset.code) {
            if (state.matched.has(target.dataset.code) && !state.selectedCapsule) {
                showMatchedRegionInfo(target.dataset.code);
                return;
            }
            handleMapRegionClick(target, target.dataset.code);
        }
    });

    // Map hover handler for tooltip (delegated)
    const mapContainer = document.getElementById('map-container');
    const tooltip = document.getElementById('map-tooltip');

    let currentMapHoverTarget = null;
    let mapRect = mapContainer.getBoundingClientRect();
    let resizeTimer = null;
    const onMapBoxChange = () => {
        mapRect = mapContainer.getBoundingClientRect();
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(handleMapResize, 300);
    };
    window.addEventListener('resize', onMapBoxChange);
    // 서랍을 열고 닫거나 전체화면이 되어 지도 칸 크기가 바뀌어도 다시 맞춤
    if (window.ResizeObserver) new ResizeObserver(onMapBoxChange).observe(mapContainer);

    d3.select('#map-svg').on('pointermove', function (event) {
        const target = event.target;
        
        // Update tooltip position if visible
        if (!tooltip.classList.contains('hidden')) {
            tooltip.style.left = (event.clientX - mapRect.left + 16) + 'px';
            tooltip.style.top = (event.clientY - mapRect.top - 40) + 'px';
        }

        if (currentMapHoverTarget === target) return;
        
        if (currentMapHoverTarget) {
            d3.select(currentMapHoverTarget).classed('highlight', false);
            currentMapHoverTarget = null;
        }

        if (isMapPath(target) && target.dataset.code) {
            if (target.classList.contains('quiz-region') && !state.matched.has(target.dataset.code)) {
                d3.select(target).classed('highlight', true);
                currentMapHoverTarget = target;

                if (state.selectedCapsule) {
                    tooltip.textContent = '여기?';
                    tooltip.classList.remove('hidden');
                    tooltip.style.left = (event.clientX - mapRect.left + 16) + 'px';
                    tooltip.style.top = (event.clientY - mapRect.top - 40) + 'px';
                }
            } else if (state.matched.has(target.dataset.code)) {
                tooltip.textContent = target.dataset.name;
                tooltip.classList.remove('hidden');
                tooltip.style.left = (event.clientX - mapRect.left + 16) + 'px';
                tooltip.style.top = (event.clientY - mapRect.top - 40) + 'px';
            }
        } else {
            tooltip.classList.add('hidden');
        }
    });

    d3.select('#map-svg').on('pointerleave', function () {
        if (currentMapHoverTarget) {
            d3.select(currentMapHoverTarget).classed('highlight', false);
            currentMapHoverTarget = null;
        }
        tooltip.classList.add('hidden');
    });

    // ===== Global pointer events for drag =====
    document.addEventListener('pointermove', handleGlobalPointerMove, { passive: false });
    document.addEventListener('pointerup', handleGlobalPointerUp, { passive: false });
    document.addEventListener('pointercancel', handleGlobalPointerCancel, { passive: false });
}

// ========== Province Selection ==========

function selectProvince(provinceCode) {
    if (provinceCode === 'ALL') {
        selectNationwideQuiz();
        return;
    }

    if (!COUNTRY_CONFIG.hierarchy.hasProvinces) return;
    const provInfo = COUNTRY_CONFIG.provinces.find(p => p.code === provinceCode);
    if (!provInfo) return;

    if (state.isNationwideMode) {
        state.isNationwideMode = false;
        d3.select('#municipalities-layer').style('display', null);
        d3.select('#provinces-layer').style('display', null);
        d3.select('#provinces-fill-layer').style('display', 'none');
        d3.selectAll('.province-fill-path')
            .classed('quiz-region', false)
            .classed('matched', false)
            .classed('highlight', false)
            .style('fill', null)
            .style('opacity', null);
    }

    state.currentProvince = provinceCode;
    state.matched = new Set();
    state.matchedColors = {};
    state.selectedCapsule = null;
    clearTimer();
    state.startTime = Date.now();
    startTimer();

    document.getElementById('view-results-btn').classList.add('hidden');

    const codeField = COUNTRY_CONFIG.hierarchy.regionCodeField;
    state.currentRegions = state.municipalitiesGeo.features.filter(
        f => f.properties[codeField] && f.properties[codeField].startsWith(provinceCode)
    );

    document.getElementById('current-province-name').textContent =
        `${provInfo.name} (${state.currentRegions.length}개 ${provInfo.unit || COUNTRY_CONFIG.labels.quizUnit})`;

    document.querySelectorAll('.province-btn:not(.mode-btn)').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.code === provinceCode);
    });

    if (window.innerWidth <= 900) {
        document.getElementById('province-sidebar').classList.remove('open');
    }

    d3.selectAll('.municipality-path')
        .classed('quiz-region', false)
        .classed('matched', false)
        .classed('highlight', false)
        .classed('drag-hover', false)
        .style('fill', null)
        .style('opacity', null)
        .style('animation', null);

    d3.select('#labels-layer').selectAll('*').remove();

    state.svg.classed('quiz-active', true);

    state.currentRegions.forEach(region => {
        d3.select(`[data-code="${region.properties[codeField]}"]`)
            .classed('quiz-region', true);
    });

    zoomToProvince(provinceCode);
    generateCapsules();
    preloadRegionImages();
    updateProgress();
    document.getElementById('capsules-instruction').classList.remove('hidden');
}

function selectNationwideQuiz() {
    state.currentProvince = 'ALL';
    state.matched = new Set();
    state.matchedColors = {};
    state.selectedCapsule = null;
    state.isNationwideMode = true;
    clearTimer();
    state.startTime = Date.now();
    startTimer();

    document.getElementById('view-results-btn').classList.add('hidden');

    if (COUNTRY_CONFIG.hierarchy.hasProvinces) {
        state.currentRegions = state.provincesGeo.features;
        document.getElementById('current-province-name').textContent =
            `${COUNTRY_CONFIG.labels.nationwideLabel} (${state.currentRegions.length}개 ${COUNTRY_CONFIG.labels.quizUnit})`;

        d3.select('#municipalities-layer').style('display', 'none');
        d3.select('#provinces-layer').style('display', 'none');
        d3.select('#provinces-fill-layer').style('display', null);

        d3.selectAll('.province-fill-path')
            .classed('quiz-region', true)
            .classed('matched', false)
            .classed('highlight', false)
            .classed('drag-hover', false)
            .style('fill', null)
            .style('opacity', null)
            .style('animation', null);
    } else {
        // Flat hierarchy (e.g. USA, UK, Germany)
        state.currentRegions = state.municipalitiesGeo.features;
        
        if (COUNTRY_CONFIG.hierarchy.filter) {
            state.currentRegions = state.currentRegions.filter(COUNTRY_CONFIG.hierarchy.filter);
        }
        
        document.getElementById('current-province-name').textContent =
            `${COUNTRY_CONFIG.name} (${state.currentRegions.length}개 ${COUNTRY_CONFIG.labels.quizUnit})`;

        // First reset all paths and mark them as inactive
        d3.selectAll('.municipality-path')
            .classed('quiz-region', false)
            .classed('matched', false)
            .classed('highlight', false)
            .classed('drag-hover', false)
            .classed('inactive', true)
            .style('fill', null)
            .style('opacity', null)
            .style('animation', null);
            
        // Then activate only the current regions
        const codeField = COUNTRY_CONFIG.hierarchy.regionCodeField;
        state.currentRegions.forEach(region => {
            d3.select(`[data-code="${region.properties[codeField]}"]`)
                .classed('quiz-region', true)
                .classed('inactive', false);
        });
    }

    document.querySelectorAll('.province-btn:not(.mode-btn)').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.code === 'ALL');
    });

    if (window.innerWidth <= 900) {
        document.getElementById('province-sidebar').classList.remove('open');
    }

    d3.select('#labels-layer').selectAll('*').remove();
    state.svg.classed('quiz-active', true);
    
    zoomToProvince('ALL');
    generateCapsules();
    preloadRegionImages();
    updateProgress();
    document.getElementById('capsules-instruction').classList.remove('hidden');
}

function resetZoomView() {
    if (state.isNationwideMode) {
        zoomToProvince('ALL');
    } else if (state.currentProvince) {
        zoomToProvince(state.currentProvince);
    } else {
        state.svg.transition().duration(600).ease(d3.easeCubicInOut)
            .call(state.zoom.transform, d3.zoomIdentity);
    }
}

// ========== Zoom-out Hint (멀리 떨어진 도시용) ==========
// COUNTRY_CONFIG.zoomOutHints = { 코드: '안내 문구' }
// 해당 이름을 골랐을 때 그 위치가 지금 화면 밖이면 안내를 띄우고 전체 보기로 축소한다.
function maybeShowZoomOutHint(code) {
    const hints = COUNTRY_CONFIG.zoomOutHints;
    if (!hints || !hints[code]) return;

    const target = document.querySelector(`#map-svg [data-code="${CSS.escape(code)}"]`);
    const svgEl = document.getElementById('map-svg');
    if (!target || !svgEl) return;

    const t = target.getBoundingClientRect();
    const v = svgEl.getBoundingClientRect();
    const cx = t.left + t.width / 2, cy = t.top + t.height / 2;
    const margin = 12;
    const inView = cx >= v.left + margin && cx <= v.right - margin &&
                   cy >= v.top + margin && cy <= v.bottom - margin;
    if (inView) return;

    showMapToast(hints[code]);
    resetZoomView();
}

function showMapToast(message) {
    let toast = document.getElementById('map-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'map-toast';
        toast.className = 'map-toast';
        const host = document.getElementById('map-svg').parentElement;
        host.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.remove('show');
    void toast.offsetWidth; // 애니메이션 다시 시작
    toast.classList.add('show');
    clearTimeout(state.mapToastTimer);
    state.mapToastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}

function zoomToProvince(provinceCode) {
    const { width, height } = COUNTRY_CONFIG.mapConfig;

    // Find the bounding box of all municipalities in this province
    const provFeatures = state.currentRegions;
    if (provFeatures.length === 0) return;

    // Create a temporary collection to get bounds
    const collection = { type: 'FeatureCollection', features: provFeatures };
    let [[x0, y0], [x1, y1]] = state.path.bounds(collection);
    // 테두리 계산이 실패하면 그려진 전체 지도로 대신
    if (!isFinite(x0) || !isFinite(x1) || !isFinite(y0) || !isFinite(y1)) {
        const all = state.baseGeo || state.municipalitiesGeo;
        [[x0, y0], [x1, y1]] = state.path.bounds(all);
    }
    // 옮겨 그린 섬 상자가 문제에 들어 있으면 상자 전체가 보이게
    (state.insetBoxes || []).forEach(({ ins, box }) => {
        if (!provFeatures.some(f => f.__inset === ins)) return;
        x0 = Math.min(x0, box[0][0]); y0 = Math.min(y0, box[0][1]);
        x1 = Math.max(x1, box[1][0]); y1 = Math.max(y1, box[1][1]);
    });

    const dx = x1 - x0;
    const dy = y1 - y0;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;

    // 화면에 실제로 보이는 영역(픽셀)을 기준으로 맞춘다.
    // 가장자리 여백을 두고, 오른쪽 위 확대·축소 단추 밑에는 지도가 깔리지 않게 한다.
    const svgRect = document.getElementById('map-svg').getBoundingClientRect();
    const upp = unitsPerPixel();
    const visW = svgRect.width * upp, visH = svgRect.height * upp;
    const ox = (width - visW) / 2, oy = (height - visH) / 2;
    const small = Math.min(svgRect.width, svgRect.height);
    const base = Math.max(14, small * 0.06) + (isTouchScreen() ? 8 : 7);
    let padL = base, padR = base, padT = base, padB = base;
    const zc = document.getElementById('zoom-controls');
    if (zc && zc.offsetParent) {
        const z = zc.getBoundingClientRect();
        padR = Math.max(padR, svgRect.right - z.left + 10);
    }
    const availW = Math.max(40, visW - (padL + padR) * upp);
    const availH = Math.max(40, visH - (padT + padB) * upp);
    const maxZoom = 60;
    const scale = Math.min(maxZoom, availW / Math.max(dx, 1e-6), availH / Math.max(dy, 1e-6));
    // 이 지역을 꽉 채운 크기의 4배까지 확대, 전체 지도의 0.7배까지 축소
    state.zoom.scaleExtent([0.7, Math.min(240, Math.max(12, scale * 4))]);

    const targetCx = ox + padL * upp + availW / 2;
    const targetCy = oy + padT * upp + availH / 2;
    const translateX = targetCx - scale * cx;
    const translateY = targetCy - scale * cy;

    state.svg.transition()
        .duration(800)
        .ease(d3.easeCubicInOut)
        .call(
            state.zoom.transform,
            d3.zoomIdentity.translate(translateX, translateY).scale(scale)
        );
}

// 손가락으로 누른 곳 가까이(24px 안)에 있는 퀴즈 도시 점을 찾는다
function findNearbyPoint(x, y) {
    const pts = document.querySelectorAll('#map-svg circle.point-marker.quiz-region, #map-svg circle.point-marker.matched');
    let best = null, bestD = isTouchScreen() ? 26 : 16;
    pts.forEach(c => {
        if (c.style.display === 'none') return;
        const r = c.getBoundingClientRect();
        const d = Math.hypot(r.left + r.width / 2 - x, r.top + r.height / 2 - y);
        if (d < bestD) { bestD = d; best = c; }
    });
    return best;
}

// 화면 크기·방향이 바뀌면 지도를 새 화면에 맞춘다
function handleMapResize() {
    if (!state.svg || !COUNTRY_CONFIG.mapConfig || !state.municipalitiesGeo) return;
    // 데이터를 불러오는 중이면 끝난 뒤 다시 시도
    if (!document.getElementById('loading-overlay').classList.contains('hidden')) {
        setTimeout(handleMapResize, 400);
        return;
    }
    const next = computeMapDims();
    const cur = COUNTRY_CONFIG.mapConfig;
    const changed = Math.abs(next.height / next.width - cur.height / cur.width) / (cur.height / cur.width) > 0.15;
    if (changed && state.matched && state.matched.size === 0 && !state.isShowingInfo) {
        // 아직 하나도 안 맞혔으면 새 비율로 다시 그린다
        const keep = {
            start: state.startTime,
            order: [...document.querySelectorAll('#capsules-container .capsule')].map(c => c.id),
            selected: state.selectedCapsule ? state.selectedCapsule.id : null,
        };
        setupSVG();
        renderFullMap();
        if (state.isNationwideMode) selectNationwideQuiz();
        else if (state.currentProvince) selectProvince(state.currentProvince);
        else applyScreenSizes();
        // 시간과 이름표 순서는 그대로
        if (keep.start && state.startTime) state.startTime = keep.start;
        const box = document.getElementById('capsules-container');
        keep.order.forEach(id => { const el = document.getElementById(id); if (el) box.appendChild(el); });
        if (keep.selected) { const el = document.getElementById(keep.selected); if (el) handleCapsuleClick(el); }
    } else {
        applyScreenSizes();
        resetZoomView();
    }
}

// ========== 아직 문제를 고르지 않았을 때 안내 ==========
function updateEmptyHint() {
    const hint = document.getElementById('map-empty-hint');
    if (!hint) return;
    const noQuiz = !state.currentRegions || state.currentRegions.length === 0;
    const drawerOpen = document.getElementById('province-sidebar').classList.contains('open');
    const selectorOpen = !document.getElementById('country-selector').classList.contains('hidden');
    hint.classList.toggle('hidden', !(noQuiz && !drawerOpen && !selectorOpen));
}

// ========== 전체화면 ==========
function isStandaloneApp() {
    return (window.matchMedia && (window.matchMedia('(display-mode: fullscreen)').matches ||
        window.matchMedia('(display-mode: standalone)').matches)) || window.navigator.standalone === true;
}

function setupFullscreen() {
    const btn = document.getElementById('fullscreen-btn');
    if (!btn || btn.dataset.ready) return;
    btn.dataset.ready = '1';
    const root = document.documentElement;
    const canFs = !!(root.requestFullscreen || root.webkitRequestFullscreen);
    const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
    // 홈 화면 앱으로 열었으면 이미 전체화면이라 단추가 필요 없음
    if (isStandaloneApp()) { btn.style.display = 'none'; btn.previousElementSibling.style.display = 'none'; return; }

    const sync = () => document.body.classList.toggle('is-fullscreen', !!fsEl());
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);

    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!canFs) {
            // 아이폰 사파리는 웹페이지 전체화면을 지원하지 않음 → 홈 화면에 추가 안내
            showMapToast('📱 아이폰은 공유 단추 → "홈 화면에 추가"로 열면 전체화면이 돼요');
            return;
        }
        if (fsEl()) {
            (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        } else {
            const req = root.requestFullscreen || root.webkitRequestFullscreen;
            const pr = req.call(root, { navigationUI: 'hide' });
            if (pr && pr.catch) pr.catch(() => showMapToast('전체화면을 열 수 없어요'));
        }
    });
}

// ========== Capsule Generation ==========

function generateCapsules() {
    const container = document.getElementById('capsules-container');
    container.innerHTML = '';

    const shuffled = [...state.currentRegions];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const nameField = COUNTRY_CONFIG.hierarchy.regionNameField;
    const codeField = COUNTRY_CONFIG.hierarchy.regionCodeField;

    shuffled.forEach(region => {
        const capsule = document.createElement('div');
        capsule.className = 'capsule';
        capsule.id = `capsule-${region.properties[codeField]}`;
        capsule.textContent = region.properties[nameField];
        capsule.dataset.code = region.properties[codeField];

        capsule.addEventListener('pointerdown', (e) => {
            handleCapsulePointerDown(e, capsule);
        });

        container.appendChild(capsule);
    });
}

// ========== Capsule Interaction (Single Pointer) ==========

function handleCapsulePointerDown(e, capsule) {
    // 이미 맞춘 이름표를 누르면 설명과 사진을 다시 보여 줌
    if (capsule.classList.contains('matched')) {
        if (!state.isShowingInfo) {
            e.stopPropagation();
            showMatchedRegionInfo(capsule.dataset.code);
        }
        return;
    }

    // Only track the FIRST pointer (single touch)
    if (state.activePointerId !== null) return;

    e.preventDefault();
    e.stopPropagation();

    state.activePointerId = e.pointerId;

    // Capture pointer to this element for reliable tracking
    capsule.setPointerCapture(e.pointerId);

    state.dragState = {
        isDragging: false,
        startX: e.clientX,
        startY: e.clientY,
        capsule: capsule,
        code: capsule.dataset.code,
        ghostEl: null,
    };
}

function handleGlobalPointerMove(e) {
    // Only handle our tracked pointer
    if (e.pointerId !== state.activePointerId) return;
    if (!state.dragState.capsule) return;

    const dx = e.clientX - state.dragState.startX;
    const dy = e.clientY - state.dragState.startY;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // Start drag if moved more than 10px threshold
    if (!state.dragState.isDragging && distance > 10) {
        state.dragState.isDragging = true;
        state.dragState.capsule.classList.add('dragging');
        maybeShowZoomOutHint(state.dragState.code);

        // Deselect any previously selected capsule
        document.querySelectorAll('.capsule.selected').forEach(c => c.classList.remove('selected'));
        state.selectedCapsule = null;

        // Create ghost element
        const ghost = document.createElement('div');
        ghost.className = 'capsule-ghost';
        ghost.textContent = state.dragState.capsule.textContent;
        document.body.appendChild(ghost);
        state.dragState.ghostEl = ghost;
    }

    if (state.dragState.isDragging && state.dragState.ghostEl) {
        // Move ghost
        state.dragState.ghostEl.style.left = e.clientX + 'px';
        state.dragState.ghostEl.style.top = e.clientY + 'px';

        // Highlight map region under cursor
        updateDragHighlight(e.clientX, e.clientY);
    }
}

function handleGlobalPointerUp(e) {
    // Only handle our tracked pointer
    if (e.pointerId !== state.activePointerId) return;

    if (state.dragState.isDragging) {
        // End drag - check drop target
        endDrag(e.clientX, e.clientY);
    } else if (state.dragState.capsule) {
        // It was a click (no significant movement)
        handleCapsuleClick(state.dragState.capsule);
    }

    // Cleanup
    cleanupDrag();
    state.activePointerId = null;
}

function handleGlobalPointerCancel(e) {
    if (e.pointerId !== state.activePointerId) return;
    cleanupDrag();
    state.activePointerId = null;
}

function cleanupDrag() {
    if (state.dragState.ghostEl) {
        state.dragState.ghostEl.remove();
    }
    if (state.dragState.capsule) {
        state.dragState.capsule.classList.remove('dragging');
    }
    if (currentDragHoverTarget) {
        d3.select(currentDragHoverTarget).classed('drag-hover', false);
        currentDragHoverTarget = null;
    }
    d3.selectAll('.drag-hover').classed('drag-hover', false);
    state.dragState = {
        isDragging: false,
        startX: 0,
        startY: 0,
        capsule: null,
        code: null,
        ghostEl: null,
    };
}

let currentDragHoverTarget = null;

function updateDragHighlight(clientX, clientY) {
    const elementUnder = document.elementFromPoint(clientX, clientY);

    if (elementUnder === currentDragHoverTarget) return;

    if (currentDragHoverTarget) {
        d3.select(currentDragHoverTarget).classed('drag-hover', false);
        currentDragHoverTarget = null;
    }

    if (elementUnder && isMapPath(elementUnder) &&
        elementUnder.classList.contains('quiz-region') &&
        !state.matched.has(elementUnder.dataset.code)) {
        d3.select(elementUnder).classed('drag-hover', true);
        currentDragHoverTarget = elementUnder;
    }
}

function endDrag(clientX, clientY) {

    const elementUnder = document.elementFromPoint(clientX, clientY);

    if (elementUnder && isMapPath(elementUnder) &&
        elementUnder.classList.contains('quiz-region') &&
        !state.matched.has(elementUnder.dataset.code)) {

        const regionCode = elementUnder.dataset.code;
        const capsuleCode = state.dragState.code;

        if (capsuleCode === regionCode) {
            handleCorrectMatch(capsuleCode);
        } else {
            handleIncorrectMatch(elementUnder, state.dragState.capsule);
        }
    }
}

// ========== Click-to-Match ==========

function handleCapsuleClick(capsule) {
    if (capsule.classList.contains('matched')) return;
    if (state.isShowingInfo) return;

    // Deselect previous
    document.querySelectorAll('.capsule.selected').forEach(c => c.classList.remove('selected'));

    // Select this capsule
    capsule.classList.add('selected');
    state.selectedCapsule = capsule;

    maybeShowZoomOutHint(capsule.dataset.code);
}

function handleMapRegionClick(pathElement, regionCode) {
    if (!state.selectedCapsule) return;
    if (state.isShowingInfo) return;
    if (!pathElement.classList.contains('quiz-region')) return;
    if (state.matched.has(regionCode)) return;

    const capsuleCode = state.selectedCapsule.dataset.code;

    if (capsuleCode === regionCode) {
        handleCorrectMatch(capsuleCode);
    } else {
        handleIncorrectMatch(pathElement, state.selectedCapsule);
    }
}

// ========== Match Handling ==========

function handleCorrectMatch(code) {
    state.matched.add(code);

    const codeField = COUNTRY_CONFIG.hierarchy.regionCodeField;
    const nameField = COUNTRY_CONFIG.hierarchy.regionNameField;

    let fillColor;
    if (state.isNationwideMode && COUNTRY_CONFIG.hierarchy.hasProvinces) {
        const prov = COUNTRY_CONFIG.provinces.find(p => p.code === code);
        fillColor = prov ? prov.color : '#06b6d4';
    } else {
        const idx = state.currentRegions.findIndex(r => r.properties[codeField] === code);
        fillColor = REGION_COLORS[idx % REGION_COLORS.length];
    }
    
    const region = state.currentRegions.find(r => r.properties[codeField] === code);
    const regionName = region ? region.properties[nameField] : code;
    
    // For TTS, try to read the nativeName if present, otherwise just the regular name
    const nativeName = region && region.properties.nativeName ? region.properties.nativeName : regionName;

    // Update map region with smooth transition
    const pathEl = d3.select(`[data-code="${code}"]`);
    pathEl
        .classed('matched', true)
        .classed('quiz-region', false)
        .classed('highlight', false)
        .classed('drag-hover', false)
        .style('fill', fillColor + 'BB')
        .style('animation', 'regionMatchGlow 0.6s ease');

    // Add name label on map
    addMapLabel(code);

    // Play correct sound
    playCorrectSound();

    // Update capsule
    const capsule = document.getElementById(`capsule-${code}`);
    if (capsule) {
        capsule.classList.add('matched');
        capsule.classList.remove('selected', 'dragging');
        capsule.style.animation = 'successPulse 0.4s ease';
        // 맞힌 이름표는 맨 뒤로 보내 남은 이름이 먼저 보이게
        setTimeout(() => {
            const box = capsule.parentElement;
            if (box) { box.appendChild(capsule); box.scrollTop = 0; }
        }, 450);
    }

    // Clear selection
    state.selectedCapsule = null;

    // Update progress
    updateProgress();

    // Show info popup + TTS
    const description = (typeof REGION_DESCRIPTIONS !== 'undefined' && REGION_DESCRIPTIONS[code])
        ? REGION_DESCRIPTIONS[code]
        : `${regionName}에 대해 알아보세요!`;

    state.matchedColors = state.matchedColors || {};
    state.matchedColors[code] = fillColor;
    state.popupCode = code;

    showInfoPopup(regionName, description, fillColor, nativeName, () => {
        if (state.matched.size === state.currentRegions.length) {
            clearTimer();
            document.getElementById('view-results-btn').classList.remove('hidden');
        }
    });
}

// ========== Info Popup + TTS ==========

function showInfoPopup(name, description, color, nativeName, onDismiss) {
    state.isShowingInfo = true;

    const popup = document.getElementById('info-popup');
    document.getElementById('info-popup-name').textContent = name;
    document.getElementById('info-popup-desc').textContent = description;
    document.getElementById('info-popup-color-bar').style.background = color;
    const hasPhoto = setInfoPopupPhoto(state.popupCode, name);
    state.popupCode = null;

    popup.classList.remove('hidden', 'fade-out');

    let popupTimeout;
    
    const dismissHandler = (e) => {
        if (!state.isShowingInfo) return;
        // 사진 출처 링크를 누를 때는 닫지 않음
        if (e && e.target && e.target.closest && e.target.closest('#info-popup-credit')) return;
        clearTimeout(popupTimeout);
        document.removeEventListener('keydown', dismissHandler);
        document.removeEventListener('pointerdown', dismissHandler);
        dismissInfoPopup(onDismiss);
    };
    
    // 자동으로 닫기 (사진이 있으면 조금 더 오래 보여 줌)
    popupTimeout = setTimeout(dismissHandler, hasPhoto ? 7000 : 4000);

    // 즉시 닫기 위한 이벤트 리스너 (팝업을 띄운 클릭 이벤트가 바로 캡처되지 않도록 약간 지연)
    setTimeout(() => {
        if (state.isShowingInfo) {
            document.addEventListener('keydown', dismissHandler);
            document.addEventListener('pointerdown', dismissHandler);
        }
    }, 50);
}



// ========== 대표 사진 (위키미디어 공용) ==========

function regionImageFile(code) {
    return (typeof REGION_IMAGES !== 'undefined' && REGION_IMAGES && code != null)
        ? REGION_IMAGES[code] : null;
}

// 작은 MD5 (위키미디어 썸네일 경로 계산용)
function md5hex(str) {
    const bytes = new TextEncoder().encode(str);
    const n = bytes.length;
    const words = new Uint32Array(((n + 8) >>> 6 << 4) + 16);
    for (let i = 0; i < n; i++) words[i >> 2] |= bytes[i] << ((i % 4) * 8);
    words[n >> 2] |= 0x80 << ((n % 4) * 8);
    words[words.length - 2] = (n * 8) >>> 0;
    words[words.length - 1] = Math.floor(n / 0x20000000);
    const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    const K = new Uint32Array(64);
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (let o = 0; o < words.length; o += 16) {
        let a = a0, b = b0, c = c0, d = d0;
        for (let i = 0; i < 64; i++) {
            let f, g;
            if (i < 16) { f = (b & c) | (~b & d); g = i; }
            else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
            else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
            else { f = c ^ (b | ~d); g = (7 * i) % 16; }
            const tmp = d; d = c; c = b;
            const sum = (a + f + K[i] + words[o + g]) >>> 0;
            const s = S[(i >> 4) * 4 + (i % 4)];
            b = (b + ((sum << s) | (sum >>> (32 - s)))) >>> 0;
            a = tmp;
        }
        a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
    }
    return [a0, b0, c0, d0].map(x => {
        let h = '';
        for (let i = 0; i < 4; i++) h += ((x >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
        return h;
    }).join('');
}

// 위키미디어 캐시 서버의 썸네일 주소 (리다이렉트 없이 바로 받음)
function commonsThumbUrl(file, width) {
    const name = file.replace(/ /g, '_');
    const h = md5hex(name);
    const enc = encodeURIComponent(name);
    const thumb = /\.tiff?$/i.test(name) ? `lossy-page1-${width}px-${enc}.jpg`
        : /\.svg$/i.test(name) ? `${width}px-${enc}.png`
        : `${width}px-${enc}`;
    return `https://upload.wikimedia.org/wikipedia/commons/thumb/${h[0]}/${h.slice(0, 2)}/${enc}/${thumb}`;
}

// 썸네일이 안 될 때(원본이 작을 때 등) 쓰는 예비 주소
function commonsFallbackUrl(file, width) {
    return 'https://commons.wikimedia.org/wiki/Special:FilePath/' +
        encodeURIComponent(file) + '?width=' + width;
}

function photoWidth() {
    return (window.devicePixelRatio || 1) > 1.5 ? 960 : 500;
}

function setInfoPopupPhoto(code, name) {
    const box = document.getElementById('info-popup-photo');
    const img = document.getElementById('info-popup-img');
    const credit = document.getElementById('info-popup-credit');
    const file = regionImageFile(code);
    box.classList.remove('loaded');
    img.onload = img.onerror = null;
    if (!file) {
        box.classList.add('hidden');
        img.removeAttribute('src');
        return false;
    }
    const width = photoWidth();
    img.alt = name + ' 대표 사진';
    img.onload = () => box.classList.add('loaded');
    img.onerror = () => {
        // 첫 주소가 안 되면 한 번만 예비 주소로 다시 시도
        img.onerror = () => box.classList.add('hidden');
        img.src = commonsFallbackUrl(file, width);
    };
    img.src = commonsThumbUrl(file, width);
    credit.href = 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(file.replace(/ /g, '_'));
    box.classList.remove('hidden');
    return true;
}

// 퀴즈를 시작하면 이번 판의 사진을 미리 받아 둔다 (팝업이 바로 뜨도록)
function preloadRegionImages() {
    if (typeof REGION_IMAGES === 'undefined' || !REGION_IMAGES) return;
    const codeField = COUNTRY_CONFIG.hierarchy.regionCodeField;
    const width = photoWidth();
    const files = (state.currentRegions || [])
        .map(r => regionImageFile(r.properties[codeField]))
        .filter(Boolean).slice(0, 80);
    state.preloaded = files.map(f => { const im = new Image(); im.decoding = 'async'; im.src = commonsThumbUrl(f, width); return im; });
}

// 이미 맞춘 지역(지도 또는 이름표)을 누르면 설명과 사진을 다시 보여 준다
function showMatchedRegionInfo(code) {
    if (state.isShowingInfo || !state.matched.has(code)) return;
    const codeField = COUNTRY_CONFIG.hierarchy.regionCodeField;
    const nameField = COUNTRY_CONFIG.hierarchy.regionNameField;
    const region = state.currentRegions.find(r => r.properties[codeField] === code);
    const name = region ? region.properties[nameField] : code;
    const description = (typeof REGION_DESCRIPTIONS !== 'undefined' && REGION_DESCRIPTIONS[code])
        ? REGION_DESCRIPTIONS[code] : `${name}에 대해 알아보세요!`;
    const color = (state.matchedColors && state.matchedColors[code]) || '#06b6d4';
    state.popupCode = code;
    showInfoPopup(name, description, color, name, null);
}

function dismissInfoPopup(onDismiss) {
    if (!state.isShowingInfo) return;
    state.isShowingInfo = false;

    const popup = document.getElementById('info-popup');
    popup.classList.add('fade-out');

    setTimeout(() => {
        popup.classList.add('hidden');
        popup.classList.remove('fade-out');
        if (onDismiss) onDismiss();
    }, 350);
}

function handleIncorrectMatch(pathElement, capsule) {
    // Shake animation on both map region and capsule
    playIncorrectSound();
    d3.select(pathElement)
        .classed('shake', true)
        .style('fill', 'rgba(239, 68, 68, 0.25)');

    if (capsule) {
        capsule.classList.add('shake', 'error-flash');
    }

    setTimeout(() => {
        d3.select(pathElement)
            .classed('shake', false)
            .style('fill', null);

        if (capsule) {
            capsule.classList.remove('shake', 'error-flash');
        }
    }, 600);
}

// ========== Map Labels ==========

function addMapLabel(code) {
    const codeField = COUNTRY_CONFIG.hierarchy.regionCodeField;
    const nameField = COUNTRY_CONFIG.hierarchy.regionNameField;
    const feature = state.currentRegions.find(r => r.properties[codeField] === code);
    if (!feature) return;

    const centroid = state.path.centroid(feature);
    if (isNaN(centroid[0]) || isNaN(centroid[1])) return;

    const labelsLayer = d3.select('#labels-layer');


    labelsLayer.append('text')
        .attr('class', 'map-label')
        .attr('x', centroid[0])
        .attr('y', centroid[1])
        .attr('text-anchor', 'middle')
        .attr('dominant-baseline', 'central')
        .text(feature.properties[nameField]);
    applyScreenSizes();
}

// ========== Progress & Timer ==========

function updateProgress() {
    const total = state.currentRegions.length;
    const matched = state.matched.size;
    const percent = total > 0 ? Math.round((matched / total) * 100) : 0;

    document.getElementById('score-text').textContent = `${matched} / ${total}`;
    document.getElementById('progress-bar').style.width = `${percent}%`;
    document.getElementById('progress-text').textContent = `${percent}%`;

    // Update province button count
    if (state.currentProvince) {
        const countEl = document.getElementById(`prov-count-${state.currentProvince}`);
        if (countEl) countEl.textContent = `${matched}/${total}`;
    }
}

function startTimer() {
    state.timerInterval = setInterval(() => {
        if (!state.startTime) return;
        const elapsed = Math.floor((Date.now() - state.startTime) / 1000);
        const minutes = String(Math.floor(elapsed / 60)).padStart(2, '0');
        const seconds = String(elapsed % 60).padStart(2, '0');
        document.getElementById('timer-text').textContent = `${minutes}:${seconds}`;
    }, 1000);
}

function clearTimer() {
    if (state.timerInterval) {
        clearInterval(state.timerInterval);
        state.timerInterval = null;
    }
    document.getElementById('timer-text').textContent = '00:00';
}

// ========== Completion ==========

function handleCompletion() {
    clearTimer();

    const elapsed = Math.floor((Date.now() - state.startTime) / 1000);
    const minutes = Math.floor(elapsed / 60);
    const seconds = elapsed % 60;
    const total = state.currentRegions.length;

    let regionTitle = COUNTRY_CONFIG.name;
    if (COUNTRY_CONFIG.hierarchy.hasProvinces && state.currentProvince !== 'ALL') {
        const provInfo = COUNTRY_CONFIG.provinces.find(p => p.code === state.currentProvince);
        if (provInfo) regionTitle = provInfo.name;
    }

    let stars = 3;
    const avgTimePerRegion = elapsed / total;
    if (avgTimePerRegion > 15) stars = 1;
    else if (avgTimePerRegion > 8) stars = 2;

    state.completedProvinces.add(state.currentProvince);
    const btn = document.querySelector(`.province-btn[data-code="${state.currentProvince}"]`);
    if (btn) btn.classList.add('completed');

    document.getElementById('completion-message').innerHTML = `
        <strong>${regionTitle}</strong>의<br>
        ${total}개 ${COUNTRY_CONFIG.labels.quizUnit}를 모두 맞추셨습니다!<br>
        <span style="color: var(--accent-cyan); font-size: 22px; font-weight: 700;">
            ${minutes}분 ${seconds}초
        </span>
    `;

    const starsEl = document.getElementById('modal-stars');
    starsEl.textContent = '⭐'.repeat(stars) + '☆'.repeat(3 - stars);

    document.getElementById('completion-modal').classList.remove('hidden');
}
