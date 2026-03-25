// static/game.js - ОБНОВЛЕННЫЙ КОД
const socket = io();
let gameState = null;
let activeTask = null;
let movement = { x: 0, y: 0 };
let progressInterval = null;
let camera = { x: 0, y: 0 };
let gameCanvas, ctx, miniMapCanvas, miniMapCtx;
let gameLoopId = null;
let keysPressed = {};
let roleRevealActive = false;
let roleRevealTimeout = null;
let domLoaded = false;
let pendingGameStart = null;
let meetingActive = false;
let votingActive = false;
const MOVEMENT_SPEED = 1.5; // Еще медленнее

// Глобальные функции для HTML кнопок
window.movePlayer = function(x, y) {
    movement.x = x;
    movement.y = y;
}

window.stopPlayer = function() {
    movement.x = 0;
    movement.y = 0;
}

window.useButton = function() {
    console.log('Кнопка USE нажата');
    if (!gameState || activeTask) return;
    
    const playerName = document.getElementById('playerName')?.value || 'Player';
    const player = gameState?.players ? Object.values(gameState.players).find(p => p.name === playerName) : null;
    
    if (!player || player.is_ghost) return;
    
    // Проверяем вентиляции (только для предателей)
    if (player.role === 'impostor' && gameState.map?.vents) {
        for (const vent of gameState.map.vents) {
            const distance = Math.sqrt(
                Math.pow(player.position.x - vent.x, 2) + 
                Math.pow(player.position.y - vent.y, 2)
            );
            
            if (distance < 30) {
                console.log('Используем вентиляцию:', vent.id);
                socket.emit('player_action', { type: 'vent', vent_id: vent.id });
                return;
            }
        }
    }
    
    // Проверяем задания
    if (gameState.map?.tasks) {
        for (const task of gameState.map.tasks) {
            const distance = Math.sqrt(
                Math.pow(player.position.x - task.x, 2) + 
                Math.pow(player.position.y - task.y, 2)
            );
            
            if (distance < 50 && !task.completed && !task.active_player) {
                console.log('Начинаем задание:', task.type);
                socket.emit('player_action', { type: 'task' });
                return;
            }
        }
    }
    
    // Проверяем тела для репорта
    if (gameState.bodies) {
        for (let i = 0; i < gameState.bodies.length; i++) {
            const body = gameState.bodies[i];
            if (body.reported) continue;
            
            const distance = Math.sqrt(
                Math.pow(player.position.x - body.position.x, 2) + 
                Math.pow(player.position.y - body.position.y, 2)
            );
            
            if (distance < 50) {
                console.log('Репостим тело:', body.player_name);
                socket.emit('player_action', { type: 'report', body_index: i });
                return;
            }
        }
    }
};

window.killButton = function() {
    console.log('Кнопка KILL нажата');
    socket.emit('player_action', { type: 'kill' });
}

window.reportButton = function() {
    console.log('Кнопка REPORT нажата');
    if (!gameState) return;
    
    const playerName = document.getElementById('playerName')?.value || 'Player';
    const player = gameState?.players ? Object.values(gameState.players).find(p => p.name === playerName) : null;
    
    if (!player || player.is_ghost) return;
    
    // Проверяем тела для репорта
    if (gameState.bodies) {
        for (let i = 0; i < gameState.bodies.length; i++) {
            const body = gameState.bodies[i];
            if (body.reported) continue;
            
            const distance = Math.sqrt(
                Math.pow(player.position.x - body.position.x, 2) + 
                Math.pow(player.position.y - body.position.y, 2)
            );
            
            if (distance < 50) {
                socket.emit('player_action', { type: 'report', body_index: i });
                return;
            }
        }
    }
}

window.emergencyButton = function() {
    console.log('Кнопка EMERGENCY нажата');
    socket.emit('player_action', { type: 'emergency' });
}

window.ventButton = function() {
    console.log('Кнопка VENT нажата');
    if (!gameState) return;
    
    const playerName = document.getElementById('playerName')?.value || 'Player';
    const player = gameState.players ? Object.values(gameState.players).find(p => p.name === playerName) : null;
    
    if (!player || player.role !== 'impostor' || !player.is_alive) return;
    
    // Если уже в вентиляции - выходим
    if (player.in_vent) {
        socket.emit('player_action', { type: 'vent', vent_id: -1 });
        return;
    }
    
    // Ищем ближайшую вентиляцию для входа
    if (gameState.map?.vents) {
        let nearestVent = null;
        let minDistance = Infinity;
        
        for (const vent of gameState.map.vents) {
            const distance = Math.sqrt(
                Math.pow(player.position.x - vent.x, 2) + 
                Math.pow(player.position.y - vent.y, 2)
            );
            
            if (distance < 30 && distance < minDistance) {
                minDistance = distance;
                nearestVent = vent;
            }
        }
        
        if (nearestVent) {
            console.log('Входим в вентиляцию:', nearestVent.id);
            socket.emit('player_action', { type: 'vent', vent_id: nearestVent.id });
        }
    }
};

window.hideTaskModal = function() {
    console.log('Скрываем модальное окно задания');
    const modal = document.getElementById('taskModal');
    if (modal) modal.style.display = 'none';
    
    if (progressInterval) {
        clearInterval(progressInterval);
        progressInterval = null;
    }
    
    if (activeTask) {
        socket.emit('cancel_task');
        activeTask = null;
    }
}

window.sendChatMessage = function() {
    const chatInput = document.getElementById('chatInput');
    if (!chatInput) return;
    
    const message = chatInput.value.trim();
    if (message && socket) {
        socket.emit('send_chat_message', { message: message });
        chatInput.value = '';
    }
}

window.sendMeetingChatMessage = function() {
    const chatInput = document.getElementById('meetingChatInput');
    if (!chatInput || !meetingActive) return;
    
    const message = chatInput.value.trim();
    if (message) {
        socket.emit('send_chat_message', { message: message });
        chatInput.value = '';
    }
}

window.sendVotingChatMessage = function() {
    const chatInput = document.getElementById('votingChatInput');
    if (!chatInput || !votingActive) return;
    
    const message = chatInput.value.trim();
    if (message) {
        socket.emit('send_chat_message', { message: message });
        chatInput.value = '';
    }
}

window.sabotageButton = function() {
    console.log('Кнопка SABOTAGE нажата');
    const modal = document.getElementById('sabotageModal');
    if (modal) {
        modal.style.display = 'block';
    }
}

window.hideSabotageModal = function() {
    console.log('Скрываем модальное окно саботажа');
    const modal = document.getElementById('sabotageModal');
    if (modal) modal.style.display = 'none';
}

window.triggerSabotage = function(type) {
    console.log('Активируем саботаж:', type);
    socket.emit('player_action', { type: 'sabotage', sabotage_type: type });
    window.hideSabotageModal();
}

// Функция переключения экранов
window.showScreen = function(screenName) {
    console.log('Переключаем экран на:', screenName);
    ['mainMenu', 'lobby', 'game', 'roleReveal'].forEach(screen => {
        const element = document.getElementById(screen);
        if (element) {
            element.style.display = 'none';
            element.classList.remove('active');
        }
    });
    
    const targetScreen = document.getElementById(screenName);
    if (targetScreen) {
        targetScreen.style.display = 'flex';
        targetScreen.classList.add('active');
        
        // Показываем/скрываем элементы в зависимости от экрана
        const mobileControls = document.querySelector('.mobile-controls');
        const gameUI = document.querySelector('.game-ui');
        const actionButtons = document.querySelectorAll('.action-btn');
        const miniMap = document.querySelector('.mini-map');
        
        if (screenName === 'game') {
            if (gameCanvas) gameCanvas.style.display = 'block';
            if (mobileControls) mobileControls.style.display = 'flex';
            if (gameUI) gameUI.style.display = 'block';
            if (miniMap) miniMap.style.display = 'block';
            actionButtons.forEach(btn => btn.style.display = 'block');
            
            // Запускаем игру если она начата
            if (gameState && !gameLoopId) {
                initGame();
            }
        } else {
            if (gameCanvas) gameCanvas.style.display = 'none';
            if (mobileControls) mobileControls.style.display = 'none';
            if (gameUI) gameUI.style.display = 'none';
            if (miniMap) miniMap.style.display = 'none';
            actionButtons.forEach(btn => btn.style.display = 'none');
        }
    }
}

// Функции для анимации ролей
function showRoleReveal() {
    roleRevealActive = true;
    const roleRevealScreen = document.getElementById('roleReveal');
    if (roleRevealScreen) {
        roleRevealScreen.style.display = 'flex';
        setTimeout(() => {
            roleRevealScreen.classList.add('active');
        }, 100);
        
        // Обратный отсчет
        let countdown = 3;
        const countdownElement = document.getElementById('countdown');
        if (countdownElement) {
            const countdownInterval = setInterval(() => {
                countdownElement.textContent = countdown;
                countdown--;
                
                if (countdown < 0) {
                    clearInterval(countdownInterval);
                    hideRoleReveal();
                    startGame();
                }
            }, 1000);
        }
    }
}

function hideRoleReveal() {
    roleRevealActive = false;
    const roleRevealScreen = document.getElementById('roleReveal');
    if (roleRevealScreen) {
        roleRevealScreen.classList.remove('active');
        setTimeout(() => {
            roleRevealScreen.style.display = 'none';
        }, 500);
    }
}

function startGame() {
    showScreen('game');
    if (gameLoopId) {
        cancelAnimationFrame(gameLoopId);
        gameLoopId = null;
    }
    initGame();
}

function initGame() {
    console.log('Инициализация игры');
    resizeCanvas();
    resizeMiniMap();
    setupControls();
    
    // Запускаем игровой цикл
    if (!gameLoopId) {
        gameLoop();
    }
}

function gameLoop() {
    if (gameState && gameState.players) {
        drawGame();
    }
    gameLoopId = requestAnimationFrame(gameLoop);
}

function drawGame() {
    if (!gameState || !gameState.map || !gameCanvas) return;
    
    const playerName = document.getElementById('playerName')?.value || 'Player';
    const currentPlayer = Object.values(gameState.players).find(p => p.name === playerName);
    if (!currentPlayer) return;
    
    updateCamera(currentPlayer);
    updateActionButtons(currentPlayer);
    
    // Очищаем канвас
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, gameCanvas.width, gameCanvas.height);
    
    ctx.save();
    ctx.translate(-camera.x, -camera.y);
    
    drawMap();
    drawBodies();
    drawPlayers(currentPlayer);
    
    // Добавляем туман войны - ИСПРАВЛЕННАЯ ВЕРСИЯ
    drawFogOfWar(currentPlayer);
    
    ctx.restore();
    
    // Рисуем мини-карту
    drawMiniMap(currentPlayer);
    
    // Обновляем интерфейс
    updateGameUI(currentPlayer);
}

function updateCamera(player) {
    if (!gameCanvas || !gameState.map) return;
    
    camera.x = player.position.x - gameCanvas.width / 2;
    camera.y = player.position.y - gameCanvas.height / 2;
    
    const mapWidth = gameState.map.width;
    const mapHeight = gameState.map.height;
    
    camera.x = Math.max(0, Math.min(camera.x, mapWidth - gameCanvas.width));
    camera.y = Math.max(0, Math.min(camera.y, mapHeight - gameCanvas.height));
}

function drawMap() {
    const map = gameState.map;
    if (!map) return;
    
    // Стены - рисуем первыми
    ctx.fillStyle = '#2c3e50';
    ctx.strokeStyle = '#34495e';
    ctx.lineWidth = 2;
    
    if (map.obstacles) {
        map.obstacles.forEach(obstacle => {
            ctx.fillRect(obstacle.x, obstacle.y, obstacle.width, obstacle.height);
            ctx.strokeRect(obstacle.x, obstacle.y, obstacle.width, obstacle.height);
        });
    }
    
    // Вентиляции - рисуем перед заданиями
    if (map.vents) {
        map.vents.forEach(vent => {
            // Основание вентиляции
            ctx.fillStyle = '#6c3483';
            ctx.beginPath();
            ctx.arc(vent.x, vent.y, 15, 0, Math.PI * 2);
            ctx.fill();
            
            // Решетка
            ctx.strokeStyle = '#8e44ad';
            ctx.lineWidth = 3;
            ctx.stroke();
            
            // Узор решетки
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(vent.x, vent.y, 8, 0, Math.PI * 2);
            ctx.stroke();
            
            ctx.beginPath();
            ctx.moveTo(vent.x - 5, vent.y);
            ctx.lineTo(vent.x + 5, vent.y);
            ctx.moveTo(vent.x, vent.y - 5);
            ctx.lineTo(vent.x, vent.y + 5);
            ctx.stroke();
            
            // Номер группы
            ctx.fillStyle = '#ffffff';
            ctx.font = '10px Arial';
            ctx.textAlign = 'center';
            ctx.fillText('G' + vent.group, vent.x, vent.y - 20);
        });
    }
    
    // Задания - рисуем самыми последними для лучшей видимости
    if (map.tasks && map.tasks.length > 0) {
        map.tasks.forEach(task => {
            const size = 25;
            
            // Цвет в зависимости от состояния
            if (task.completed) {
                ctx.fillStyle = 'rgba(0, 255, 0, 0.9)';
            } else if (task.active_player) {
                ctx.fillStyle = 'rgba(76, 201, 240, 0.9)';
            } else {
                ctx.fillStyle = 'rgba(241, 196, 15, 0.9)';
            }
            
            // Рисуем квадрат задания
            ctx.fillRect(task.x - size/2, task.y - size/2, size, size);
            
            // Обводка
            ctx.strokeStyle = task.completed ? '#00ff00' : '#ffffff';
            ctx.lineWidth = 2;
            ctx.strokeRect(task.x - size/2, task.y - size/2, size, size);
            
            // Иконка в центре
            ctx.fillStyle = '#000000';
            ctx.font = 'bold 14px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            
            let icon = '⚙️';
            if (task.type === 'wires') icon = '🔌';
            else if (task.type === 'download') icon = '📥';
            
            ctx.fillText(icon, task.x, task.y);
            
            // Надпись над заданием
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 11px Arial';
            ctx.fillText(task.type || 'Task', task.x, task.y - 20);
            
            // Прогресс-бар для активных заданий
            if (task.active_player && task.progress > 0) {
                ctx.fillStyle = 'rgba(76, 201, 240, 0.8)';
                const barWidth = size * (task.progress / 100);
                ctx.fillRect(task.x - size/2, task.y - size/2 - 8, barWidth, 4);
            }
        });
    }
    if (map.emergency_buttons) {
        map.emergency_buttons.forEach(button => {
            // Основание кнопки
            ctx.fillStyle = '#e74c3c';
            ctx.beginPath();
            ctx.arc(button.x, button.y, 20, 0, Math.PI * 2);
            ctx.fill();
            
            // Обводка
            ctx.strokeStyle = '#c0392b';
            ctx.lineWidth = 3;
            ctx.stroke();
            
            // Значок тревоги
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 16px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('🚨', button.x, button.y);
            
            // Подпись
            ctx.font = '10px Arial';
            ctx.fillText(button.name || 'Кнопка', button.x, button.y - 25);
        });
    }

    // Кнопки экстренного собрания
    if (map.emergency_buttons) {
        map.emergency_buttons.forEach(button => {
            // Основание кнопки
            ctx.fillStyle = '#e74c3c';
            ctx.beginPath();
            ctx.arc(button.x, button.y, 20, 0, Math.PI * 2);
            ctx.fill();
            
            // Обводка
            ctx.strokeStyle = '#c0392b';
            ctx.lineWidth = 3;
            ctx.stroke();
            
            // Значок тревоги
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 16px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('🚨', button.x, button.y);
            
            // Подпись
            ctx.font = '10px Arial';
            ctx.fillText(button.name || 'Кнопка', button.x, button.y - 25);
        });
    }
}

// Обновляем функцию emergencyButton
window.emergencyButton = function() {
    console.log('Кнопка EMERGENCY нажата');
    if (!gameState) return;
    
    const playerName = document.getElementById('playerName')?.value || 'Player';
    const player = gameState?.players ? Object.values(gameState.players).find(p => p.name === playerName) : null;
    
    if (!player || player.is_ghost) return;
    
    // Проверяем, находится ли игрок рядом с кнопкой экстренного собрания
    let nearButton = false;
    if (gameState.map?.emergency_buttons) {
        for (const button of gameState.map.emergency_buttons) {
            const distance = Math.sqrt(
                Math.pow(player.position.x - button.x, 2) + 
                Math.pow(player.position.y - button.y, 2)
            );
            
            if (distance < 50) {
                nearButton = true;
                break;
            }
        }
    }
    
    if (!nearButton) {
        alert('Чтобы вызвать собрание, подойдите к кнопке экстренного вызова!');
        return;
    }
    
    socket.emit('player_action', { type: 'emergency' });
}
// Обновляем функцию emergencyButton
window.emergencyButton = function() {
    console.log('Кнопка EMERGENCY нажата');
    if (!gameState) return;
    
    const playerName = document.getElementById('playerName')?.value || 'Player';
    const player = gameState?.players ? Object.values(gameState.players).find(p => p.name === playerName) : null;
    
    if (!player || player.is_ghost) return;
    
    // Проверяем, находится ли игрок рядом с кнопкой экстренного собрания
    let nearButton = false;
    if (gameState.map?.emergency_buttons) {
        for (const button of gameState.map.emergency_buttons) {
            const distance = Math.sqrt(
                Math.pow(player.position.x - button.x, 2) + 
                Math.pow(player.position.y - button.y, 2)
            );
            
            if (distance < 50) {
                nearButton = true;
                break;
            }
        }
    }
    
    if (!nearButton) {
        alert('Чтобы вызвать собрание, подойдите к кнопке экстренного вызова!');
        return;
    }
    
    socket.emit('player_action', { type: 'emergency' });
}
// ТУМАН ВОЙНЫ - ПОЛНОСТЬЮ ПЕРЕПИСАННЫЙ
function drawFogOfWar(currentPlayer) {
    const visibilityRadius = 300;
    
    // Сохраняем контекст
    ctx.save();
    
    // Создаем маску видимости вокруг игрока
    ctx.globalCompositeOperation = 'destination-out';
    
    // Полностью прозрачный круг вокруг игрока
    ctx.beginPath();
    ctx.arc(
        currentPlayer.position.x - camera.x,
        currentPlayer.position.y - camera.y,
        visibilityRadius,
        0,
        Math.PI * 2
    );
    ctx.fillStyle = 'rgba(0, 0, 0, 0)';
    ctx.fill();
    
    // Плавное затемнение от края круга
    const gradient = ctx.createRadialGradient(
        currentPlayer.position.x - camera.x,
        currentPlayer.position.y - camera.y,
        visibilityRadius * 0.8,
        currentPlayer.position.x - camera.x,
        currentPlayer.position.y - camera.y,
        visibilityRadius
    );
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0.8)');
    
    ctx.fillStyle = gradient;
    ctx.fill();
    
    // Восстанавливаем режим композиции
    ctx.globalCompositeOperation = 'source-over';
    
    // Легкое затемнение всей карты для лучшего контраста
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.fillRect(0, 0, gameCanvas.width, gameCanvas.height);
    
    ctx.restore();
}

function drawBodies() {
    if (!gameState.bodies) return;
    
    gameState.bodies.forEach(body => {
        if (body.reported) return;
        
        // Проверяем видимость тела
        const playerName = document.getElementById('playerName')?.value || 'Player';
        const currentPlayer = gameState.players ? Object.values(gameState.players).find(p => p.name === playerName) : null;
        if (!currentPlayer) return;
        
        const distance = Math.sqrt(
            Math.pow(currentPlayer.position.x - body.position.x, 2) + 
            Math.pow(currentPlayer.position.y - body.position.y, 2)
        );
        
        // Если тело вне радиуса видимости - не рисуем
        if (distance > 250) return;
        
        // Проверяем, не закрыто ли тело стеной
        if (isPlayerBehindWall(currentPlayer, body)) return;
        
        // Спрайт тела
        ctx.fillStyle = '#8b0000';
        ctx.fillRect(body.position.x - 15, body.position.y - 15, 30, 30);
        
        ctx.strokeStyle = '#ff0000';
        ctx.lineWidth = 3;
        ctx.strokeRect(body.position.x - 15, body.position.y - 15, 30, 30);
        
        // Крестик
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(body.position.x - 10, body.position.y - 10);
        ctx.lineTo(body.position.x + 10, body.position.y + 10);
        ctx.moveTo(body.position.x + 10, body.position.y - 10);
        ctx.lineTo(body.position.x - 10, body.position.y + 10);
        ctx.stroke();
        
        ctx.fillStyle = '#ffffff';
        ctx.font = '12px Arial';
        ctx.textAlign = 'center';
        ctx.fillText(body.player_name, body.position.x, body.position.y - 25);
    });
}

function drawPlayers(currentPlayer) {
    if (!gameState.players) return;
    
    const visibilityRadius = 300;
    
    Object.values(gameState.players).forEach(player => {
        if (player.in_vent) return;
        
        // Призраки видят всех других призраков
        if (player.is_ghost) {
            if (!currentPlayer.is_ghost) return; // Живые не видят призраков
        } else {
            // Если текущий игрок призрак, он видит всех
            if (currentPlayer.is_ghost) {
                // Призраки видят всех
            } else {
                // Живые игроки не видят призраков
                if (player.is_ghost) return;
            }
        }
        
        // Проверяем видимость для живых игроков
        if (!currentPlayer.is_ghost && !player.is_ghost) {
            const distance = Math.sqrt(
                Math.pow(currentPlayer.position.x - player.position.x, 2) + 
                Math.pow(currentPlayer.position.y - player.position.y, 2)
            );
            
            // Если игрок вне радиуса видимости - пропускаем
            if (distance > visibilityRadius && player.name !== currentPlayer.name) {
                return;
            }
            
            // Проверяем, не закрыт ли игрок стеной
            if (player.name !== currentPlayer.name && isPlayerBehindWall(currentPlayer, player)) {
                return;
            }
        }
        
        // Рисуем игрока
        ctx.fillStyle = player.color;
        ctx.beginPath();
        ctx.arc(player.position.x, player.position.y, 15, 0, Math.PI * 2);
        ctx.fill();
        
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 3;
        ctx.stroke();
        
        // Индикатор смерти
        if (!player.is_alive) {
            ctx.fillStyle = '#ffffff';
            ctx.font = '16px Arial';
            ctx.textAlign = 'center';
            ctx.fillText('💀', player.position.x, player.position.y + 5);
        }
        
        // Имя игрока
        ctx.fillStyle = '#ffffff';
        ctx.font = '12px Arial';
        ctx.textAlign = 'center';
        
        // Проверяем расстояние для отображения имени
        const distance = Math.sqrt(
            Math.pow(currentPlayer.position.x - player.position.x, 2) + 
            Math.pow(currentPlayer.position.y - player.position.y, 2)
        );
        
        if (distance < 250 || currentPlayer.is_ghost) {
            ctx.fillText(player.name, player.position.x, player.position.y - 25);
        }
    });
}


function isPlayerBehindWall(viewer, target) {
    // Призраки видят через стены
    if (viewer.is_ghost) {
        return false;
    }
    
    if (!gameState.map.obstacles) return false;
    
    for (const obstacle of gameState.map.obstacles) {
        if (lineIntersectsRect(
            viewer.position.x, viewer.position.y,
            target.position.x, target.position.y,
            obstacle.x, obstacle.y, obstacle.width, obstacle.height
        )) {
            return true;
        }
    }
    return false;
}

function lineIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
    return (
        lineIntersectsLine(x1, y1, x2, y2, rx, ry, rx + rw, ry) ||
        lineIntersectsLine(x1, y1, x2, y2, rx + rw, ry, rx + rw, ry + rh) ||
        lineIntersectsLine(x1, y1, x2, y2, rx, ry + rh, rx + rw, ry + rh) ||
        lineIntersectsLine(x1, y1, x2, y2, rx, ry, rx, ry + rh)
    );
}

function lineIntersectsLine(x1, y1, x2, y2, x3, y3, x4, y4) {
    const denom = (y4 - y3) * (x2 - x1) - (x4 - x3) * (y2 - y1);
    if (denom === 0) return false;
    
    const ua = ((x4 - x3) * (y1 - y3) - (y4 - y3) * (x1 - x3)) / denom;
    const ub = ((x2 - x1) * (y1 - y3) - (y2 - y1) * (x1 - x3)) / denom;
    
    return ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1;
}

function drawMiniMap(player) {
    if (!miniMapCanvas || !gameState.map) return;
    
    miniMapCtx.fillStyle = 'rgba(0, 0, 0, 0.8)';
    miniMapCtx.fillRect(0, 0, miniMapCanvas.width, miniMapCanvas.height);
    
    const mapWidth = gameState.map.width;
    const mapHeight = gameState.map.height;
    const scaleX = miniMapCanvas.width / mapWidth;
    const scaleY = miniMapCanvas.height / mapHeight;
    
    miniMapCtx.fillStyle = '#2c3e50';
    if (gameState.map.obstacles) {
        gameState.map.obstacles.forEach(obstacle => {
            miniMapCtx.fillRect(
                obstacle.x * scaleX,
                obstacle.y * scaleY,
                obstacle.width * scaleX,
                obstacle.height * scaleY
            );
        });
    }
    
    if (gameState.map.tasks) {
        gameState.map.tasks.forEach(task => {
            if (!task.completed) {
                miniMapCtx.fillStyle = task.active_player ? '#4cc9f0' : '#ffff00';
                miniMapCtx.fillRect(
                    task.x * scaleX - 2,
                    task.y * scaleY - 2,
                    4, 4
                );
            }
        });
    }
    
    if (gameState.bodies) {
        gameState.bodies.forEach(body => {
            if (!body.reported) {
                const playerName = document.getElementById('playerName')?.value || 'Player';
                const currentPlayer = gameState.players ? Object.values(gameState.players).find(p => p.name === playerName) : null;
                if (!currentPlayer) return;
                
                const distance = Math.sqrt(
                    Math.pow(currentPlayer.position.x - body.position.x, 2) + 
                    Math.pow(currentPlayer.position.y - body.position.y, 2)
                );
                
                if (distance <= 250) {
                    miniMapCtx.fillStyle = '#ff0000';
                    miniMapCtx.fillRect(
                        body.position.x * scaleX - 2,
                        body.position.y * scaleY - 2,
                        4, 4
                    );
                }
            }
        });
    }
    
    if (gameState.players) {
        Object.values(gameState.players).forEach(p => {
            if (p.is_ghost && !player.is_ghost) return;
            
            miniMapCtx.fillStyle = p.color;
            miniMapCtx.beginPath();
            miniMapCtx.arc(
                p.position.x * scaleX,
                p.position.y * scaleY,
                3, 0, Math.PI * 2
            );
            miniMapCtx.fill();
            
            if (p.name === player.name) {
                miniMapCtx.strokeStyle = '#ffffff';
                miniMapCtx.lineWidth = 2;
                miniMapCtx.stroke();
            }
        });
    }
    
    miniMapCtx.strokeStyle = '#ffffff';
    miniMapCtx.lineWidth = 1;
    miniMapCtx.strokeRect(
        camera.x * scaleX,
        camera.y * scaleY,
        gameCanvas.width * scaleX,
        gameCanvas.height * scaleY
    );
}

function updateGameUI(player) {
    if (!gameState || !gameState.players) return;
    
    const safeUpdate = (id, value) => {
        const element = document.getElementById(id);
        if (element) {
            if (typeof value === 'number') value = value.toString();
            element.textContent = value;
        }
    };
    
    const players = Object.values(gameState.players);
    const alivePlayers = players.filter(p => p.is_alive && !p.is_ghost);
    
    safeUpdate('playerCount', players.length);
    safeUpdate('aliveCount', alivePlayers.length);
    safeUpdate('totalTasks', gameState.map.tasks ? gameState.map.tasks.length : 0);
    safeUpdate('tasksCompleted', player.tasks_completed || 0);
    
    const taskList = document.getElementById('taskList');
    if (taskList && gameState.map.tasks) {
        taskList.innerHTML = '';
        gameState.map.tasks.forEach(task => {
            const div = document.createElement('div');
            div.className = 'task-item';
            
            let statusClass = 'pending';
            let statusText = '✗';
            if (task.completed) {
                statusClass = 'completed';
                statusText = '✓';
            } else if (task.active_player) {
                statusClass = 'inprogress';
                statusText = '⟳';
            }
            
            div.innerHTML = `<div class="task-status ${statusClass}"></div>${task.type} ${statusText}`;
            taskList.appendChild(div);
        });
    }
}

function updateActionButtons(player) {
    if (!gameState) return;
    
    const killBtn = document.getElementById('killBtn');
    const reportBtn = document.getElementById('reportBtn');
    const emergencyBtn = document.getElementById('emergencyBtn');
    const ventBtn = document.getElementById('ventBtn');
    const sabotageBtn = document.getElementById('sabotageBtn');
    
    // Кнопка убийства
    if (killBtn) {
        const canKill = player.role === 'impostor' && player.is_alive;
        killBtn.style.display = canKill ? 'flex' : 'none';
        
        if (canKill) {
            const hasTarget = Object.values(gameState.players).some(p => 
                p.role === 'crewmate' && p.is_alive && !p.is_ghost &&
                Math.sqrt(Math.pow(player.position.x - p.position.x, 2) + 
                         Math.pow(player.position.y - p.position.y, 2)) < 50
            );
            killBtn.style.opacity = hasTarget ? '1' : '0.3';
        }
    }
    
    // Кнопка репорта
    if (reportBtn) {
        const canReport = player.is_alive;
        reportBtn.style.display = canReport ? 'flex' : 'none';
        
        if (canReport) {
            const hasBody = gameState.bodies && gameState.bodies.some(body => 
                !body.reported &&
                Math.sqrt(Math.pow(player.position.x - body.position.x, 2) + 
                         Math.pow(player.position.y - body.position.y, 2)) < 50
            );
            reportBtn.style.opacity = hasBody ? '1' : '0.3';
        }
    }
    
    // Кнопка экстренного собрания
    if (emergencyBtn) {
        const canEmergency = player.is_alive;
        emergencyBtn.style.display = canEmergency ? 'flex' : 'none';
        emergencyBtn.style.opacity = canEmergency ? '1' : '0.5';
    }
    
    // Кнопка вентиляции
    if (ventBtn) {
        const canVent = player.role === 'impostor' && player.is_alive;
        ventBtn.style.display = canVent ? 'flex' : 'none';
        
        if (canVent) {
            const nearVent = gameState.map.vents && gameState.map.vents.some(vent => 
                Math.sqrt(Math.pow(player.position.x - vent.x, 2) + 
                         Math.pow(player.position.y - vent.y, 2)) < 30
            );
            
            if (player.in_vent) {
                ventBtn.textContent = 'ВЫЙТИ💨';
                ventBtn.style.opacity = '1';
            } else {
                ventBtn.textContent = 'ЛЮК💨';
                ventBtn.style.opacity = nearVent ? '1' : '0.3';
            }
        }
    }
    
    // Кнопка саботажа
    if (sabotageBtn) {
        const canSabotage = player.role === 'impostor' && player.is_alive;
        sabotageBtn.style.display = canSabotage ? 'flex' : 'none';
        sabotageBtn.style.opacity = canSabotage ? '1' : '0.5';
    }
}

// Управление
// Управление - С КЕЙБИНДАМИ
function setupControls() {
    keysPressed = {};
    
    window.addEventListener('keydown', (e) => {
        const key = e.key.toLowerCase();
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
            e.preventDefault();
            keysPressed[key] = true;
        }
        
        // Горячие клавиши для действий
        if (e.key === 'e' || e.key === 'E') {
            e.preventDefault();
            window.useButton();
        } else if (e.key === 'r' || e.key === 'R') {
            e.preventDefault();
            window.reportButton();
        } else if (e.key === 'q' || e.key === 'Q') {
            e.preventDefault();
            window.killButton();
        } else if (e.key === 'f' || e.key === 'F') {
            e.preventDefault();
            window.emergencyButton();
        } else if (e.key === 'v' || e.key === 'V') {
            e.preventDefault();
            window.ventButton();
        } else if (e.key === 'z' || e.key === 'Z') {
            e.preventDefault();
            window.sabotageButton();
        }
    });

    window.addEventListener('keyup', (e) => {
        const key = e.key.toLowerCase();
        if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
            e.preventDefault();
            keysPressed[key] = false;
        }
    });

    // Постоянное обновление движения
    setInterval(updateMovement, 50);
}

function updateMovement() {
    if (meetingActive || votingActive) {
        movement.x = 0;
        movement.y = 0;
        return;
    }
    
    movement.x = 0;
    movement.y = 0;
    
    if (keysPressed['w'] || keysPressed['arrowup']) movement.y = -1;
    if (keysPressed['s'] || keysPressed['arrowdown']) movement.y = 1;
    
    if (keysPressed['a'] || keysPressed['arrowleft']) movement.x = -1;
    if (keysPressed['d'] || keysPressed['arrowright']) movement.x = 1;
    
    if (movement.x !== 0 && movement.y !== 0) {
        movement.x *= 0.7071;
        movement.y *= 0.7071;
    }
    
    if (socket && socket.connected && (movement.x !== 0 || movement.y !== 0)) {
        socket.emit('player_move', { 
            x: movement.x * MOVEMENT_SPEED,
            y: movement.y * MOVEMENT_SPEED
        });
    }
}

function createWireTaskGUI(config) {
    return `
        <div class="wire-task">
            <p>Соедините провода в правильном порядке:</p>
            <div class="wire-connections">
                ${config.wires.map(wire => `
                    <div class="wire" data-color="${wire}">
                        <div class="wire-start" style="background: ${wire}"></div>
                        <div class="wire-end"></div>
                    </div>
                `).join('')}
            </div>
            <div class="wire-targets">
                ${config.solution.map((color, i) => `
                    <div class="wire-target" data-target="${i}">
                        <div class="target-connector"></div>
                    </div>
                `).join('')}
            </div>
        </div>
    `;
}

function createProgressBarGUI(config) {
    return `
        <div class="progress-task">
            <p>Загрузка данных...</p>
            <div class="progress-container">
                <div class="progress-bar">
                    <div class="progress-fill" style="width: 0%"></div>
                </div>
                <span class="progress-text">0%</span>
            </div>
        </div>
    `;
}

function resizeCanvas() {
    if (!gameCanvas) return;
    
    if (gameState && gameState.map) {
        gameCanvas.width = Math.min(window.innerWidth * 0.95, 800);
        gameCanvas.height = Math.min(window.innerHeight * 0.7, 600);
    } else {
        gameCanvas.width = 800;
        gameCanvas.height = 600;
    }
}

function resizeMiniMap() {
    if (!miniMapCanvas) return;
    miniMapCanvas.width = 200;
    miniMapCanvas.height = 150;
}

function addChatMessage(player, message, color) {
    const chatMessages = document.getElementById('chatMessages');
    if (!chatMessages) return;
    
    const messageElement = document.createElement('div');
    messageElement.className = 'chat-message';
    messageElement.innerHTML = `
        <span class="chat-player" style="color: ${color}">${player}:</span>
        <span class="chat-text">${message}</span>
    `;
    
    chatMessages.appendChild(messageElement);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function addMeetingChatMessage(player, message, color) {
    const chatMessages = document.getElementById('meetingChatMessages');
    if (!chatMessages) return;
    
    const messageElement = document.createElement('div');
    messageElement.className = 'chat-message';
    messageElement.innerHTML = `
        <span class="chat-player" style="color: ${color}">${player}:</span>
        <span class="chat-text">${message}</span>
    `;
    
    chatMessages.appendChild(messageElement);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function addVotingChatMessage(player, message, color) {
    const chatMessages = document.getElementById('votingChatMessages');
    if (!chatMessages) return;
    
    const messageElement = document.createElement('div');
    messageElement.className = 'chat-message';
    messageElement.innerHTML = `
        <span class="chat-player" style="color: ${color}">${player}:</span>
        <span class="chat-text">${message}</span>
    `;
    
    chatMessages.appendChild(messageElement);
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

// Основная инициализация
document.addEventListener('DOMContentLoaded', function() {
    console.log('DOM загружен, инициализируем...');
    domLoaded = true;
    
    gameCanvas = document.getElementById('gameCanvas');
    miniMapCanvas = document.getElementById('miniMapCanvas');
    
    if (!gameCanvas || !miniMapCanvas) {
        console.error('Canvas элементы не найдены!');
        return;
    }
    
    ctx = gameCanvas.getContext('2d');
    miniMapCtx = miniMapCanvas.getContext('2d');
    
    gameCanvas.style.display = 'none';
    resizeCanvas();
    resizeMiniMap();
    
    const setupButton = (id, handler) => {
        const button = document.getElementById(id);
        if (button) {
            button.addEventListener('click', handler);
            console.log('Обработчик назначен для:', id);
        } else {
            console.warn('Кнопка не найдена:', id);
        }
    };

    setupButton('createBtn', () => {
        const playerName = document.getElementById('playerName')?.value || 'Player';
        console.log('Создаем лобби для:', playerName);
        socket.emit('create_lobby', { player_name: playerName });
    });

    setupButton('joinBtn', () => {
        const playerName = document.getElementById('playerName')?.value || 'Player';
        const roomCode = document.getElementById('roomCode')?.value.toUpperCase() || '';
        console.log('Присоединяемся к комнате:', roomCode);
        socket.emit('join_lobby', { player_name: playerName, room_code: roomCode });
    });

    setupButton('startBtn', () => {
        console.log('Запускаем игру');
        socket.emit('start_game');
    });

    setupButton('leaveBtn', () => {
        console.log('Покидаем лобби');
        showScreen('mainMenu');
        socket.disconnect();
        setTimeout(() => socket.connect(), 100);
    });

    setupButton('cancelTaskBtn', window.hideTaskModal);
    setupButton('killBtn', window.killButton);
    setupButton('reportBtn', window.reportButton);
    setupButton('emergencyBtn', window.emergencyButton);
    setupButton('sabotageBtn', window.sabotageButton);
    setupButton('sabotageClose', window.hideSabotageModal);
    setupButton('sabotageLights', () => window.triggerSabotage('lights'));
    setupButton('sabotageOxygen', () => window.triggerSabotage('oxygen'));
    setupButton('sabotageReactor', () => window.triggerSabotage('reactor'));
    setupButton('sabotageComms', () => window.triggerSabotage('comms'));
    setupButton('voteButton', () => {
        const voteOptions = document.getElementById('voteOptions');
        const selectedValue = voteOptions ? voteOptions.value : 'skip';
        socket.emit('cast_vote', { target: selectedValue });
    });
    setupButton('sendChatBtn', window.sendChatMessage);
    setupButton('returnToLobbyBtn', () => showScreen('lobby'));

    const setupChatInput = (inputId, sendFunction) => {
        const chatInput = document.getElementById(inputId);
        if (chatInput) {
            chatInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    sendFunction();
                }
            });
        }
    };

    setupChatInput('chatInput', window.sendChatMessage);
    setupChatInput('meetingChatInput', window.sendMeetingChatMessage);
    setupChatInput('votingChatInput', window.sendVotingChatMessage);

    socket.on('connect', function() {
        console.log('Подключено к серверу');
        document.body.classList.add('connected');
        document.body.classList.remove('disconnected');
    });

    socket.on('disconnect', function() {
        console.log('Отключено от сервера');
        document.body.classList.remove('connected');
        document.body.classList.add('disconnected');
    });

    socket.on('lobby_created', function(data) {
        console.log('Лобби создано:', data.room_code);
        document.getElementById('lobbyCode').textContent = data.room_code;
        showScreen('lobby');
    });

    socket.on('lobby_joined', function(data) {
        console.log('Присоединились к лобби:', data.room_code);
        document.getElementById('lobbyCode').textContent = data.room_code;
        showScreen('lobby');
    });

    socket.on('lobby_updated', function(data) {
        console.log('Лобби обновлено:', data.players.length, 'игроков');
        const playerList = document.getElementById('playerList');
        if (playerList) {
            playerList.innerHTML = '';
            data.players.forEach(player => {
                const div = document.createElement('div');
                div.className = 'player-item';
                div.innerHTML = `<div class="player-color" style="background:${player.color}"></div>${player.name}`;
                playerList.appendChild(div);
            });
        }
        
        const startBtn = document.getElementById('startBtn');
        if (startBtn) {
            const playerName = document.getElementById('playerName').value || 'Player';
            const isHost = data.players.length > 0 && data.players[0].name === playerName;
            
            startBtn.style.display = data.players.length > 1 ? 'inline-block' : 'none';
            startBtn.disabled = !isHost;
            startBtn.title = isHost ? 'Начать игру' : 'Только хост может начать игру';
        }
    });

    socket.on('vent_used', function(data) {
        console.log('Вентиляция использована:', data.player, data.action);
        if (data.action === 'enter') {
            addChatMessage('Система', `${data.player} вошел в вентиляцию`, '#9b59b6');
        } else {
            addChatMessage('Система', `${data.player} вышел из вентиляции`, '#9b59b6');
        }
    });

    socket.on('game_started', function(data) {
        console.log('Игра началась!');
        gameState = data;
        showRoleReveal();
    });

    socket.on('game_state', function(data) {
        gameState = data;
    });

    socket.on('role_assigned', function(data) {
        console.log('Роль назначена:', data.role);
        const roleElement = document.getElementById('playerRole');
        const revealRoleElement = document.getElementById('revealedRole');
        const roleDescription = document.getElementById('roleDescription');
        
        if (roleElement) {
            roleElement.textContent = data.role;
            roleElement.className = `role-info ${data.role}`;
        }
        
        if (revealRoleElement) {
            revealRoleElement.textContent = data.role === 'impostor' ? 'ПРЕДАТЕЛЬ' : 'ЧЛЕН ЭКИПАЖА';
            revealRoleElement.className = `role-reveal ${data.role}`;
        }
        
        if (roleDescription) {
            if (data.role === 'impostor') {
                roleDescription.innerHTML = 'Ваша цель - устранить всех членов экипажа<br>Не попадитесь!';
            } else {
                roleDescription.innerHTML = 'Выполняйте задания и избегайте предателей<br>Выживите любой ценой!';
            }
        }
    });

    socket.on('task_started', function(data) {
        console.log('Задание начато:', data.task_id);
        activeTask = data.task_id;
        const modal = document.getElementById('taskModal');
        if (modal) {
            document.getElementById('taskTitle').textContent = data.title;
            document.getElementById('taskDescription').textContent = data.description;
            
            const taskGui = document.getElementById('taskGui');
            taskGui.innerHTML = '';
            
            if (data.gui_config.type === 'wiring') {
                taskGui.innerHTML = createWireTaskGUI(data.gui_config);
            } else if (data.gui_config.type === 'progress_bar') {
                taskGui.innerHTML = createProgressBarGUI(data.gui_config);
            } else {
                taskGui.innerHTML = '<p>Выполните задание</p>';
            }
            
            modal.style.display = 'block';
        }
    });

    socket.on('task_completed', function(data) {
        console.log('Задание завершено:', data.task_id);
        activeTask = null;
        const modal = document.getElementById('taskModal');
        if (modal) modal.style.display = 'none';
        if (progressInterval) clearInterval(progressInterval);
    });

    socket.on('task_cancelled', function(data) {
        console.log('Задание отменено:', data.task_id);
        activeTask = null;
        const modal = document.getElementById('taskModal');
        if (modal) modal.style.display = 'none';
        if (progressInterval) clearInterval(progressInterval);
    });

    socket.on('player_killed', function(data) {
        console.log(`Игрок ${data.victim} был убит ${data.killer}`);
        addChatMessage('Система', `${data.victim} был убит!`, '#ff4754');
    });

    socket.on('chat_message', function(data) {
        console.log('Чат сообщение:', data.player, data.message);
        
        addChatMessage(data.player, data.message, data.color);
        
        if (meetingActive) {
            addMeetingChatMessage(data.player, data.message, data.color);
        }
        
        if (votingActive) {
            addVotingChatMessage(data.player, data.message, data.color);
        }
    });

    socket.on('meeting_started', function(data) {
        console.log('Начато собрание');
        meetingActive = true;
        const modal = document.getElementById('meetingModal');
        if (modal) {
            const chatMessages = document.getElementById('meetingChatMessages');
            if (chatMessages) chatMessages.innerHTML = '';
            
            document.getElementById('meetingStarter').textContent = data.meeting.started_by;
            document.getElementById('meetingReason').textContent = 
                data.meeting.reason === 'body_reported' ? 'Обнаружено тело' : 'Экстренное собрание';
            modal.style.display = 'block';
            
            let timeLeft = data.meeting.time_left;
            const timerElement = document.getElementById('meetingTimer');
            const timerInterval = setInterval(() => {
                if (timerElement) timerElement.textContent = timeLeft;
                timeLeft--;
                
                if (timeLeft < 0) {
                    clearInterval(timerInterval);
                    socket.emit('meeting_start');
                }
            }, 1000);
        }
    });

    socket.on('voting_started', function(data) {
        console.log('Начато голосование');
        votingActive = true;
        meetingActive = false;
        const modal = document.getElementById('votingModal');
        if (modal) {
            const chatMessages = document.getElementById('votingChatMessages');
            if (chatMessages) chatMessages.innerHTML = '';
            
            document.getElementById('meetingModal').style.display = 'none';
            modal.style.display = 'block';
            
            const voteOptions = document.getElementById('voteOptions');
            if (voteOptions) {
                voteOptions.innerHTML = '<option value="skip">Пропустить голосование</option>';
                
                const alivePlayers = Object.values(data.players).filter(p => p.is_alive);
                alivePlayers.forEach(player => {
                    if (player.name !== (document.getElementById('playerName').value || 'Player')) {
                        const option = document.createElement('option');
                        option.value = player.name;
                        option.textContent = player.name;
                        voteOptions.appendChild(option);
                    }
                });
            }
            
            let timeLeft = data.meeting.time_left;
            const timerElement = document.getElementById('votingTimer');
            const timerInterval = setInterval(() => {
                if (timerElement) timerElement.textContent = timeLeft;
                timeLeft--;
                
                if (timeLeft < 0) {
                    clearInterval(timerInterval);
                    socket.emit('cast_vote', { target: 'skip' });
                }
            }, 1000);
        }
    });

    socket.on('meeting_ended', function(data) {
        console.log('Собрание завершено:', data);
        meetingActive = false;
        votingActive = false;
        const modal = document.getElementById('meetingResults');
        if (modal) {
            document.getElementById('votingModal').style.display = 'none';
            modal.style.display = 'block';
            
            const resultsElement = document.getElementById('resultsText');
            if (resultsElement) {
                resultsElement.textContent = data.ejected ? 
                    `${data.ejected} был изгнан!` : 'Никто не был изгнан';
            }
            
            setTimeout(() => {
                modal.style.display = 'none';
            }, 3000);
        }
    });

    socket.on('game_over', function(data) {
        console.log('Игра окончена. Победитель:', data.winner);
        const modal = document.getElementById('gameOverModal');
        if (modal) {
            modal.style.display = 'block';
            
            const titleElement = document.getElementById('gameOverTitle');
            const messageElement = document.getElementById('gameOverMessage');
            
            if (data.winner === 'impostors') {
                titleElement.textContent = 'ПРЕДАТЕЛИ ПОБЕДИЛИ!';
                titleElement.className = 'impostor-win';
                messageElement.textContent = 'Предателям удалось устранить всех членов экипажа';
            } else {
                titleElement.textContent = 'ЭКИПАЖ ПОБЕДИЛ!';
                titleElement.className = 'crewmate-win';
                messageElement.textContent = 'Экипаж успешно выполнил задания и выжил';
            }
            
            setTimeout(() => {
                modal.style.display = 'none';
                showScreen('lobby');
            }, 5000);
        }
    });

    socket.on('sabotage_triggered', function(data) {
        console.log('Саботаж активирован:', data.type);
        addChatMessage('Система', `Активирован саботаж: ${data.type}`, '#ff4754');
    });

    socket.on('error', function(data) {
        console.error('Ошибка:', data.message);
        alert(data.message);
    });

    window.addEventListener('resize', () => {
        resizeCanvas();
        resizeMiniMap();
    });

    console.log('Инициализация завершена');
});
