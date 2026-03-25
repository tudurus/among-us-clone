// static/editor.js - упрощенная версия без сохранения/загрузки на сервер
const socket = io('/editor');
let canvas, ctx;
let currentTool = 'select';
let objects = {
    walls: [],
    spawns: [],
    tasks: [],
    vents: []
};
let selectedObject = null;
let isDrawing = false;
let startX, startY;
let offsetX = 0, offsetY = 0;
let scale = 1;
let gridSize = 20;
let isPanning = false;
let lastPanX, lastPanY;
let mapWidth = 800;
let mapHeight = 600;

// Типы заданий и их конфигурации
const TASK_TYPES = {
    wires: {
        name: "Проводка",
        description: "Соединение проводов",
        gui_config: {
            type: "wiring",
            wires: ["red", "blue", "green", "yellow"],
            solution: ["red", "blue", "green"]
        }
    },
    download: {
        name: "Загрузка",
        description: "Загрузка данных",
        gui_config: {
            type: "progress_bar",
            speed: 10
        }
    },
    simple: {
        name: "Простое",
        description: "Простое задание",
        gui_config: {
            type: "simple",
            text: "Выполните задание"
        }
    }
};

// Инициализация
document.addEventListener('DOMContentLoaded', function() {
    canvas = document.getElementById('editorCanvas');
    ctx = canvas.getContext('2d');
    
    // Инициализация полей размера карты
    document.getElementById('mapWidth').value = mapWidth;
    document.getElementById('mapHeight').value = mapHeight;
    
    setupEventListeners();
    drawGrid();
    updateStatusBar();
});

function setupEventListeners() {
    // Кнопки панели инструментов
    document.querySelectorAll('[data-tool]').forEach(btn => {
        btn.addEventListener('click', function() {
            currentTool = this.dataset.tool;
            updateToolSelection();
            updateStatusBar();
        });
    });
    
    // Кнопки управления
    document.getElementById('newBtn').addEventListener('click', newMap);
    document.getElementById('zoomIn').addEventListener('click', zoomIn);
    document.getElementById('zoomOut').addEventListener('click', zoomOut);
    document.getElementById('resetView').addEventListener('click', resetView);
    document.getElementById('downloadBtn').addEventListener('click', downloadMap);
    document.getElementById('uploadBtn').addEventListener('click', function() {
        document.getElementById('fileInput').click();
    });
    
    document.getElementById('fileInput').addEventListener('change', handleFileUpload);
    
    // Обработчики изменения размера карты
    document.getElementById('resizeMapBtn').addEventListener('click', resizeMap);
    document.getElementById('mapWidth').addEventListener('change', updateMapSizePreview);
    document.getElementById('mapHeight').addEventListener('change', updateMapSizePreview);
    
    // Canvas события
    canvas.addEventListener('mousedown', handleMouseDown);
    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mouseup', handleMouseUp);
    canvas.addEventListener('mouseleave', handleMouseUp);
    canvas.addEventListener('wheel', handleWheel);
    
    // Обновление координат мыши
    canvas.addEventListener('mousemove', function(e) {
        const rect = canvas.getBoundingClientRect();
        const x = (e.clientX - rect.left - offsetX) / scale;
        const y = (e.clientY - rect.top - offsetY) / scale;
        document.getElementById('coordinates').textContent = `X: ${Math.round(x)}, Y: ${Math.round(y)}`;
    });
}

function updateToolSelection() {
    document.querySelectorAll('[data-tool]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tool === currentTool);
    });
}

function updateStatusBar() {
    document.getElementById('selectedTool').textContent = `Текущий инструмент: ${
        currentTool === 'select' ? 'Выделение' :
        currentTool === 'wall' ? 'Стена' :
        currentTool === 'spawn' ? 'Точка спавна' :
        currentTool === 'task' ? 'Задание' : 'Вентиляция'
    }`;
    
    const totalCount = Object.values(objects).reduce((sum, arr) => sum + arr.length, 0);
    document.getElementById('objectCount').textContent = `Объектов: ${totalCount}`;
    document.getElementById('mapSize').textContent = `Размер: ${mapWidth}x${mapHeight}`;
}

function drawGrid() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Сохраняем контекст
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    
    // Рисуем границы карты
    ctx.strokeStyle = 'rgba(76, 201, 240, 0.5)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, mapWidth, mapHeight);
    
    // Рисуем сетку
    ctx.strokeStyle = 'rgba(100, 100, 100, 0.3)';
    ctx.lineWidth = 0.5;
    
    // Вертикальные линии
    for (let x = 0; x <= mapWidth; x += gridSize) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, mapHeight);
        ctx.stroke();
    }
    
    // Горизонтальные линии
    for (let y = 0; y <= mapHeight; y += gridSize) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(mapWidth, y);
        ctx.stroke();
    }
    
    // Рисуем объекты
    drawObjects();
    
    // Восстанавливаем контекст
    ctx.restore();
}

function drawObjects() {
    // Сначала рисуем стены (фон)
    objects.walls.forEach(wall => {
        ctx.fillStyle = '#2c3e50';
        ctx.strokeStyle = wall === selectedObject ? '#e74c3c' : '#34495e';
        ctx.lineWidth = wall === selectedObject ? 3 : 1;
        ctx.fillRect(wall.x, wall.y, wall.width, wall.height);
        ctx.strokeRect(wall.x, wall.y, wall.width, wall.height);
    });
    
    // Затем точки спавна
    objects.spawns.forEach(spawn => {
        ctx.fillStyle = spawn === selectedObject ? '#e74c3c' : '#2ecc71';
        ctx.beginPath();
        ctx.arc(spawn.x, spawn.y, 8, 0, Math.PI * 2);
        ctx.fill();
        
        ctx.strokeStyle = spawn === selectedObject ? '#e74c3c' : '#27ae60';
        ctx.lineWidth = 2;
        ctx.stroke();
        
        // Крестик внутри
        ctx.strokeStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(spawn.x - 4, spawn.y - 4);
        ctx.lineTo(spawn.x + 4, spawn.y + 4);
        ctx.moveTo(spawn.x + 4, spawn.y - 4);
        ctx.lineTo(spawn.x - 4, spawn.y + 4);
        ctx.stroke();
    });
    
    // Задания
    objects.tasks.forEach(task => {
        ctx.fillStyle = task === selectedObject ? '#e74c3c' : '#f1c40f';
        ctx.fillRect(task.x - 10, task.y - 10, 20, 20);
        
        ctx.strokeStyle = task === selectedObject ? '#e74c3c' : '#f39c12';
        ctx.lineWidth = 2;
        ctx.strokeRect(task.x - 10, task.y - 10, 20, 20);
        
        // Тип задания
        ctx.fillStyle = '#000';
        ctx.font = '10px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(task.type?.substring(0, 3) || 'TSK', task.x, task.y + 3);
    });
    
    // Вентиляции (самые верхние)
    objects.vents.forEach(vent => {
        ctx.fillStyle = vent === selectedObject ? '#e74c3c' : '#8e44ad';
        ctx.beginPath();
        ctx.arc(vent.x, vent.y, 12, 0, Math.PI * 2);
        ctx.fill();
        
        ctx.strokeStyle = vent === selectedObject ? '#e74c3c' : '#9b59b6';
        ctx.lineWidth = 2;
        ctx.stroke();
        
        // Знак вентиляции
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(vent.x, vent.y, 6, 0, Math.PI * 2);
        ctx.stroke();
        
        ctx.beginPath();
        ctx.moveTo(vent.x - 4, vent.y);
        ctx.lineTo(vent.x + 4, vent.y);
        ctx.moveTo(vent.x, vent.y - 4);
        ctx.lineTo(vent.x, vent.y + 4);
        ctx.stroke();
        
        // Группа
        ctx.fillStyle = '#ffffff';
        ctx.font = '8px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('G' + (vent.group || 1), vent.x, vent.y + 3);
    });
}

function handleMouseDown(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left - offsetX) / scale;
    const y = (e.clientY - rect.top - offsetY) / scale;
    
    if (e.button === 1 || e.ctrlKey) {
        isPanning = true;
        lastPanX = e.clientX;
        lastPanY = e.clientY;
        canvas.style.cursor = 'grabbing';
        return;
    }
    
    if (currentTool === 'select') {
        selectedObject = findObjectAt(x, y);
        if (selectedObject) {
            showObjectProperties(selectedObject);
        } else {
            document.getElementById('propertiesContent').innerHTML = '<p>Выберите объект для редактирования свойств</p>';
        }
        drawGrid();
    } else {
        isDrawing = true;
        startX = x;
        startY = y;
    }
}

function handleMouseMove(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left - offsetX) / scale;
    const y = (e.clientY - rect.top - offsetY) / scale;
    
    if (isPanning) {
        const dx = e.clientX - lastPanX;
        const dy = e.clientY - lastPanY;
        offsetX += dx;
        offsetY += dy;
        lastPanX = e.clientX;
        lastPanY = e.clientY;
        drawGrid();
        return;
    }
    
    if (isDrawing && currentTool !== 'select') {
        drawGrid();
        ctx.save();
        ctx.translate(offsetX, offsetY);
        ctx.scale(scale, scale);
        
        ctx.strokeStyle = getColorForTool(currentTool);
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        
        switch(currentTool) {
            case 'wall':
                const width = x - startX;
                const height = y - startY;
                ctx.strokeRect(startX, startY, width, height);
                break;
            case 'spawn':
            case 'task':
            case 'vent':
                ctx.beginPath();
                ctx.arc(startX, startY, 10, 0, Math.PI * 2);
                ctx.stroke();
                break;
        }
        
        ctx.restore();
    }
}

function handleMouseUp(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left - offsetX) / scale;
    const y = (e.clientY - rect.top - offsetY) / scale;
    
    if (isPanning) {
        isPanning = false;
        canvas.style.cursor = 'default';
        return;
    }
    
    if (isDrawing && currentTool !== 'select') {
        const width = Math.abs(x - startX);
        const height = Math.abs(y - startY);
        const minX = Math.min(startX, x);
        const minY = Math.min(startY, y);
        
        switch(currentTool) {
            case 'wall':
                if (width > 5 && height > 5) {
                    objects.walls.push({
                        x: minX,
                        y: minY,
                        width: width,
                        height: height
                    });
                }
                break;
            case 'spawn':
                objects.spawns.push({
                    x: startX,
                    y: startY
                });
                break;
            case 'task':
                objects.tasks.push({
                    x: startX,
                    y: startY,
                    type: 'simple',
                    title: 'Задание',
                    description: 'Выполните задание',
                    duration: 10,
                    gui_config: TASK_TYPES.simple.gui_config
                });
                break;
            case 'vent':
                objects.vents.push({
                    x: startX,
                    y: startY,
                    group: 1,
                    connections: []
                });
                break;
        }
        
        isDrawing = false;
        drawGrid();
        updateStatusBar();
    }
}

function handleWheel(e) {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    const newScale = Math.max(0.1, Math.min(3, scale + delta));
    
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    
    const worldX = (mouseX - offsetX) / scale;
    const worldY = (mouseY - offsetY) / scale;
    
    scale = newScale;
    
    offsetX = mouseX - worldX * scale;
    offsetY = mouseY - worldY * scale;
    
    drawGrid();
}

function findObjectAt(x, y) {
    // Проверяем в обратном порядке рисования (сверху вниз)
    
    // Сначала вентиляции (самые верхние)
    for (let i = objects.vents.length - 1; i >= 0; i--) {
        const vent = objects.vents[i];
        const distance = Math.sqrt((x - vent.x) ** 2 + (y - vent.y) ** 2);
        if (distance <= 15) {
            return vent;
        }
    }
    
    // Затем задания
    for (let i = objects.tasks.length - 1; i >= 0; i--) {
        const task = objects.tasks[i];
        const distance = Math.sqrt((x - task.x) ** 2 + (y - task.y) ** 2);
        if (distance <= 12) {
            return task;
        }
    }
    
    // Точки спавна
    for (let i = objects.spawns.length - 1; i >= 0; i--) {
        const spawn = objects.spawns[i];
        const distance = Math.sqrt((x - spawn.x) ** 2 + (y - spawn.y) ** 2);
        if (distance <= 10) {
            return spawn;
        }
    }
    
    // Стены (последними)
    for (let i = objects.walls.length - 1; i >= 0; i--) {
        const wall = objects.walls[i];
        if (x >= wall.x && x <= wall.x + wall.width && 
            y >= wall.y && y <= wall.y + wall.height) {
            return wall;
        }
    }
    
    return null;
}

function getColorForTool(tool) {
    switch(tool) {
        case 'wall': return '#2c3e50';
        case 'spawn': return '#2ecc71';
        case 'task': return '#f1c40f';
        case 'vent': return '#8e44ad';
        default: return '#ffffff';
    }
}

// В функции showObjectProperties добавим обработку точек спавна
function showObjectProperties(obj) {
    const propertiesContent = document.getElementById('propertiesContent');
    let html = '';
    
    if (obj) {
        html = '<div class="property-group">';
        html += `<label>X:</label><input type="number" id="propX" value="${Math.round(obj.x || 0)}">`;
        html += `<label>Y:</label><input type="number" id="propY" value="${Math.round(obj.y || 0)}">`;
        
        if (obj.width !== undefined) {
            html += `<label>Ширина:</label><input type="number" id="propWidth" value="${Math.round(obj.width)}">`;
        }
        
        if (obj.height !== undefined) {
            html += `<label>Высота:</label><input type="number" id="propHeight" value="${Math.round(obj.height)}">`;
        }
        
        if (obj.type !== undefined) {
            html += `<label>Тип задания:</label>
                    <select id="propType">
                        ${Object.keys(TASK_TYPES).map(type => 
                            `<option value="${type}" ${obj.type === type ? 'selected' : ''}>${TASK_TYPES[type].name}</option>`
                        ).join('')}
                    </select>`;
            
            html += `<label>Название:</label><input type="text" id="propTitle" value="${obj.title || 'Задание'}">`;
            html += `<label>Описание:</label><textarea id="propDesc" rows="3">${obj.description || ''}</textarea>`;
            html += `<label>Длительность (сек):</label><input type="number" id="propDuration" value="${obj.duration || 10}">`;
        }
        
        if (obj.group !== undefined) {
            html += `<label>Группа:</label><input type="number" id="propGroup" value="${obj.group || 1}" min="1" max="10">`;
            html += `<label>Связи (ID через запятую):</label><input type="text" id="propConnections" value="${obj.connections ? obj.connections.join(',') : ''}">`;
        }
        
        html += '<button id="deleteObject" class="tool-btn" style="margin-top: 10px; background: #ff4754;">Удалить</button>';
        html += '</div>';
    } else {
        html = '<p>Выберите объект для редактирования свойств</p>';
    }
    
    propertiesContent.innerHTML = html;
    
    // Добавляем обработчики событий
    setupPropertyHandlers(obj);
}

function setupPropertyHandlers(obj) {
    if (!obj) return;
    
    document.getElementById('propX')?.addEventListener('change', function() {
        obj.x = parseInt(this.value) || 0;
        drawGrid();
    });
    
    document.getElementById('propY')?.addEventListener('change', function() {
        obj.y = parseInt(this.value) || 0;
        drawGrid();
    });
    
    document.getElementById('propWidth')?.addEventListener('change', function() {
        obj.width = parseInt(this.value) || 1;
        drawGrid();
    });
    
    document.getElementById('propHeight')?.addEventListener('change', function() {
        obj.height = parseInt(this.value) || 1;
        drawGrid();
    });
    
    document.getElementById('propType')?.addEventListener('change', function() {
        obj.type = this.value;
        drawGrid();
    });
    
    document.getElementById('propTitle')?.addEventListener('change', function() {
        obj.title = this.value;
    });
    
    document.getElementById('propDesc')?.addEventListener('change', function() {
        obj.description = this.value;
    });
    
    document.getElementById('propDuration')?.addEventListener('change', function() {
        obj.duration = parseInt(this.value) || 10;
    });
    
    document.getElementById('propGroup')?.addEventListener('change', function() {
        obj.group = parseInt(this.value) || 1;
        drawGrid();
    });
    
    document.getElementById('propConnections')?.addEventListener('change', function() {
        obj.connections = this.value.split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id));
        drawGrid();
    });
    
    document.getElementById('deleteObject')?.addEventListener('click', function() {
        deleteObject(obj);
    });
}

function deleteObject(obj) {
    for (const key in objects) {
        const index = objects[key].indexOf(obj);
        if (index > -1) {
            objects[key].splice(index, 1);
            break;
        }
    }
    selectedObject = null;
    document.getElementById('propertiesContent').innerHTML = '<p>Выберите объект для редактирования свойств</p>';
    drawGrid();
    updateStatusBar();
}

function newMap() {
    if (confirm('Вы уверены, что хотите создать новую карту? Все несохраненные изменения будут потеряны.')) {
        objects = {
            walls: [],
            spawns: [],
            tasks: [],
            vents: []
        };
        selectedObject = null;
        mapWidth = 800;
        mapHeight = 600;
        document.getElementById('mapName').value = 'Новая карта';
        document.getElementById('mapWidth').value = mapWidth;
        document.getElementById('mapHeight').value = mapHeight;
        document.getElementById('propertiesContent').innerHTML = '<p>Выберите объект для редактирования свойств</p>';
        
        canvas.width = mapWidth;
        canvas.height = mapHeight;
        
        drawGrid();
        updateStatusBar();
    }
}

function zoomIn() {
    scale = Math.min(3, scale + 0.1);
    drawGrid();
}

function zoomOut() {
    scale = Math.max(0.1, scale - 0.1);
    drawGrid();
}

function resetView() {
    offsetX = 0;
    offsetY = 0;
    scale = 1;
    drawGrid();
}

function downloadMap() {
    const mapName = document.getElementById('mapName').value || 'map';
    const mapData = getCurrentMapData();
    
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(mapData, null, 2));
    const downloadAnchorNode = document.createElement('a');
    downloadAnchorNode.setAttribute("href", dataStr);
    downloadAnchorNode.setAttribute("download", mapName + ".json");
    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
}

function handleFileUpload(event) {
    const file = event.target.files[0];
    if (file && file.type === 'application/json') {
        const reader = new FileReader();
        reader.onload = function(e) {
            try {
                const mapData = JSON.parse(e.target.result);
                loadMapData(mapData);
                if (mapData.name) {
                    document.getElementById('mapName').value = mapData.name;
                }
                alert('Карта успешно загружена!');
            } catch (error) {
                alert('Ошибка чтения файла: ' + error.message);
            }
        };
        reader.readAsText(file);
    } else {
        alert('Пожалуйста, выберите JSON файл');
    }
}

function loadMapData(data) {
    objects.walls = data.obstacles ? data.obstacles.map(o => ({
        x: o.x,
        y: o.y,
        width: o.width,
        height: o.height
    })) : [];
    
    objects.spawns = data.spawnPoints ? data.spawnPoints.map(s => ({
        x: s.x,
        y: s.y
    })) : [];
    
    objects.tasks = data.tasks ? data.tasks.map(t => ({
        x: t.x,
        y: t.y,
        type: t.type,
        title: t.title,
        description: t.description,
        duration: t.duration,
        gui_config: t.gui_config
    })) : [];
    
    objects.vents = data.vents ? data.vents.map(v => ({
        x: v.x,
        y: v.y,
        group: v.group,
        connections: v.connections || []
    })) : [];
    
    mapWidth = data.width || 800;
    mapHeight = data.height || 600;
    
    document.getElementById('mapName').value = data.name || 'Загруженная карта';
    document.getElementById('mapWidth').value = mapWidth;
    document.getElementById('mapHeight').value = mapHeight;
    
    canvas.width = mapWidth;
    canvas.height = mapHeight;
    
    drawGrid();
    updateStatusBar();
}

function getCurrentMapData() {
    const mapName = document.getElementById('mapName').value || 'Новая карта';
    
    return {
        name: mapName,
        width: mapWidth,
        height: mapHeight,
        spawnPoints: objects.spawns.map(s => ({x: s.x, y: s.y})),
        obstacles: objects.walls.map(w => ({
            x: w.x,
            y: w.y,
            width: w.width,
            height: w.height
        })),
        tasks: objects.tasks.map((t, i) => ({
            id: i + 1,
            x: t.x,
            y: t.y,
            type: t.type || 'simple',
            title: t.title || 'Задание',
            description: t.description || 'Выполните задание',
            duration: t.duration || 10,
            gui_config: t.gui_config || TASK_TYPES[t.type]?.gui_config || {}
        })),
        vents: objects.vents.map((v, i) => ({
            id: i + 1,
            x: v.x,
            y: v.y,
            group: v.group || 1,
            connections: v.connections || []
        }))
    };
}

function resizeMap() {
    const newWidth = parseInt(document.getElementById('mapWidth').value) || 800;
    const newHeight = parseInt(document.getElementById('mapHeight').value) || 600;
    
    if (newWidth < 400 || newWidth > 2000 || newHeight < 300 || newHeight > 2000) {
        alert('Недопустимый размер карты. Минимальный: 400x300, Максимальный: 2000x2000');
        return;
    }
    
    let needsClipping = false;
    
    objects.walls.forEach(wall => {
        if (wall.x + wall.width > newWidth || wall.y + wall.height > newHeight) {
            needsClipping = true;
        }
    });
    
    objects.spawns.forEach(spawn => {
        if (spawn.x > newWidth || spawn.y > newHeight) {
            needsClipping = true;
        }
    });
    
    objects.tasks.forEach(task => {
        if (task.x > newWidth || task.y > newHeight) {
            needsClipping = true;
        }
    });
    
    objects.vents.forEach(vent => {
        if (vent.x > newWidth || vent.y > newHeight) {
            needsClipping = true;
        }
    });
    
    if (needsClipping) {
        if (!confirm('Некоторые объекты выходят за новые границы карты. Они будут обрезаны. Продолжить?')) {
            return;
        }
        
        objects.walls = objects.walls.filter(wall => 
            wall.x < newWidth && wall.y < newHeight
        ).map(wall => ({
            x: Math.min(wall.x, newWidth - 10),
            y: Math.min(wall.y, newHeight - 10),
            width: Math.min(wall.width, newWidth - wall.x),
            height: Math.min(wall.height, newHeight - wall.y)
        }));
        
        objects.spawns = objects.spawns.filter(spawn => 
            spawn.x < newWidth && spawn.y < newHeight
        );
        
        objects.tasks = objects.tasks.filter(task => 
            task.x < newWidth && task.y < newHeight
        );
        
        objects.vents = objects.vents.filter(vent => 
            vent.x < newWidth && vent.y < newHeight
        );
    }
    
    mapWidth = newWidth;
    mapHeight = newHeight;
    
    canvas.width = mapWidth;
    canvas.height = mapHeight;
    
    drawGrid();
    updateStatusBar();
}

function updateMapSizePreview() {
    const width = document.getElementById('mapWidth').value;
    const height = document.getElementById('mapHeight').value;
    document.getElementById('mapSize').textContent = `Размер: ${width}x${height}`;
}
