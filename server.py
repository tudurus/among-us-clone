# server.py - ПОЛНЫЙ ИСПРАВЛЕННЫЙ КОД
from flask import Flask, render_template, send_from_directory, request, jsonify, send_file
from flask_socketio import SocketIO, emit, join_room, leave_room
import random
import string
import time
import math
import json
import os
from werkzeug.utils import secure_filename
import copy

app = Flask(__name__)
socketio = SocketIO(app, cors_allowed_origins="*")
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024

# Создаем директории для карт если их нет
os.makedirs('maps', exist_ok=True)
os.makedirs('maps/custom', exist_ok=True)
os.makedirs('uploads', exist_ok=True)

# Глобальные переменные
rooms = {}
players = {}
bodies = {}
last_kill_time = {}
meeting_cooldown = {}
custom_maps = {}
vent_cooldown = {}
sabotages = {}  # Для отслеживания активных саботажей

def generate_room_code():
    return ''.join(random.choices(string.ascii_uppercase, k=6))

def load_custom_maps():
    """Загружает все пользовательские карты"""
    custom_maps.clear()
    try:
        for filename in os.listdir('maps/custom'):
            if filename.endswith('.json'):
                with open(f'maps/custom/{filename}', 'r', encoding='utf-8') as f:
                    map_data = json.load(f)
                    map_name = filename.replace('.json', '')
                    custom_maps[map_name] = map_data
    except Exception as e:
        print(f"Ошибка загрузки карт: {e}")

def save_custom_map(map_name, map_data):
    """Сохраняет пользовательскую карту"""
    try:
        safe_name = secure_filename(map_name)
        if not safe_name:
            safe_name = 'unnamed_map'
        
        with open(f'maps/custom/{safe_name}.json', 'w', encoding='utf-8') as f:
            json.dump(map_data, f, ensure_ascii=False, indent=2)
        load_custom_maps()
        return True
    except Exception as e:
        print(f"Ошибка сохранения карты: {e}")
        return False

load_custom_maps()

def safe_int(value, default=0):
    """Безопасное преобразование в int"""
    if value is None:
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default

def safe_float(value, default=0.0):
    """Безопасное преобразование в float"""
    if value is None:
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default

def safe_str(value, default=""):
    """Безопасное преобразование в строку"""
    if value is None:
        return default
    return str(value)

def normalize_map_data(map_data):
    """Нормализует данные карты, убирая циклические ссылки"""
    if not isinstance(map_data, dict):
        return base_map.copy()
    
    normalized = {
        "name": safe_str(map_data.get("name"), "Unknown Map"),
        "width": safe_int(map_data.get("width"), 800),
        "height": safe_int(map_data.get("height"), 600),
        "spawnPoints": [],
        "obstacles": [],
        "tasks": [],
        "vents": [],
        "sabotage_points": []  # Добавляем точки саботажей
    }
    
    # Нормализуем точки спавна
    spawn_points = map_data.get("spawnPoints", [])
    if isinstance(spawn_points, list):
        for spawn in spawn_points:
            if isinstance(spawn, dict):
                normalized["spawnPoints"].append({
                    "x": safe_int(spawn.get("x"), 0),
                    "y": safe_int(spawn.get("y"), 0)
                })
    
    # Нормализуем препятствия
    obstacles = map_data.get("obstacles", [])
    if isinstance(obstacles, list):
        for obstacle in obstacles:
            if isinstance(obstacle, dict):
                normalized["obstacles"].append({
                    "x": safe_int(obstacle.get("x"), 0),
                    "y": safe_int(obstacle.get("y"), 0),
                    "width": safe_int(obstacle.get("width"), 0),
                    "height": safe_int(obstacle.get("height"), 0)
                })
    
    # Нормализуем задания
    tasks = map_data.get("tasks", [])
    if isinstance(tasks, list):
        for i, task in enumerate(tasks):
            if isinstance(task, dict):
                normalized["tasks"].append({
                    "id": safe_int(task.get("id"), i + 1),
                    "x": safe_int(task.get("x"), 0),
                    "y": safe_int(task.get("y"), 0),
                    "type": safe_str(task.get("type"), "simple"),
                    "title": safe_str(task.get("title"), "Задание"),
                    "description": safe_str(task.get("description"), "Выполните задание"),
                    "duration": safe_int(task.get("duration"), 10),
                    "required_items": task.get("required_items", []),
                    "completion_condition": task.get("completion_condition", {}),
                    "gui_config": task.get("gui_config", {})
                })
    
    # Нормализуем вентиляции
    vents = map_data.get("vents", [])
    if isinstance(vents, list):
        for i, vent in enumerate(vents):
            if isinstance(vent, dict):
                normalized["vents"].append({
                    "id": safe_int(vent.get("id"), i + 1),
                    "x": safe_int(vent.get("x"), 0),
                    "y": safe_int(vent.get("y"), 0),
                    "group": safe_int(vent.get("group"), 1),
                    "connections": vent.get("connections", [])
                })
    
    # Нормализуем точки саботажей
    sabotage_points = map_data.get("sabotage_points", [])
    if isinstance(sabotage_points, list):
        for i, point in enumerate(sabotage_points):
            if isinstance(point, dict):
                normalized["sabotage_points"].append({
                    "id": safe_int(point.get("id"), i + 1),
                    "x": safe_int(point.get("x"), 0),
                    "y": safe_int(point.get("y"), 0),
                    "type": safe_str(point.get("type"), "lights"),
                    "name": safe_str(point.get("name"), "Саботаж")
                })
    
    return normalized

def serialize_game_state(room_code):
    """Сериализует состояние игры, избегая циклических ссылок"""
    if room_code not in rooms:
        return {}
    
    room = rooms[room_code]
    serialized_players = {}
    
    for sid, player in room["players"].items():
        serialized_players[sid] = {
            "name": player["name"],
            "color": player["color"],
            "role": player["role"],
            "position": dict(player["position"]),
            "is_alive": player["is_alive"],
            "is_ghost": player.get("is_ghost", False),
            "tasks_completed": player.get("tasks_completed", 0),
            "in_vent": player.get("in_vent", False)
        }
    
    return {
        "players": serialized_players,
        "map": room["map"],
        "bodies": [dict(body) for body in bodies.get(room_code, [])],
        "sabotages": sabotages.get(room_code, {})  # Добавляем активные саботажи
    }

def check_collision(x, y, obstacles, player_size=15):
    """Проверка коллизий с препятствиями"""
    if not obstacles:
        return False
        
    for obstacle in obstacles:
        if (obstacle["x"] < x + player_size/2 and 
            obstacle["x"] + obstacle["width"] > x - player_size/2 and
            obstacle["y"] < y + player_size/2 and 
            obstacle["y"] + obstacle["height"] > y - player_size/2):
            return True
    return False

#базовая карта
base_map = {
    "name": "Skeld",
    "width": 1000, #размер экрана - 800 ширины на 600 высоты
    "height": 600,
    "spawnPoints": [
        {"x": 100, "y": 100}, {"x": 200, "y": 100}, 
        {"x": 300, "y": 100}, {"x": 400, "y": 100},
        {"x": 500, "y": 100}, {"x": 600, "y": 100},
        {"x": 100, "y": 500}, {"x": 200, "y": 500},
        {"x": 300, "y": 500}, {"x": 400, "y": 500}
    ],
    "obstacles": [
        {"x": 250, "y": 150, "width": 100, "height": 20},
        {"x": 250, "y": 150, "width": 20, "height": 100},
        {"x": 330, "y": 150, "width": 20, "height": 100},
    ],
    "tasks": [
        {
            "id": 1,
            "x": 200, 
            "y": 100, 
            "type": "wires", 
            "title": "Починка проводки",
            "description": "Соедините провода правильного цвета",
            "duration": 10,
            "gui_config": {
                "type": "wiring",
                "wires": ["red", "blue", "green", "yellow"],
                "solution": ["red", "blue", "green"]
            }
        },
        {
            "id": 2,
            "x": 400, 
            "y": 300, 
            "type": "download", 
            "title": "Загрузка данных",
            "description": "Дождитесь завершения загрузки",
            "duration": 8,
            "gui_config": {
                "type": "progress_bar",
                "speed": 10
            }
        }
    ],
    "vents": [
        {
            "id": 1,
            "x": 350,
            "y": 180,
            "group": 1,
            "connections": [2]
        },
        {
            "id": 2,
            "x": 450,
            "y": 280,
            "group": 1,
            "connections": [1]
        }
    ],
    "emergency_buttons": [
        {"x": 400, "y": 300, "name": "Главная кнопка"},
        {"x": 100, "y": 100, "name": "Запасная кнопка"}
    ]
}

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/editor')
def editor():
    return render_template('editor.html')

@app.route('/static/<path:path>')
def send_static(path):
    return send_from_directory('static', path)

@app.route('/api/maps')
def get_maps():
    maps_list = list(custom_maps.keys())
    return jsonify({"maps": maps_list})

@app.route('/api/map/<map_name>')
def get_map(map_name):
    if map_name in custom_maps:
        return jsonify(custom_maps[map_name])
    return jsonify({"error": "Map not found"}), 404

@app.route('/api/download_map/<map_name>')
def download_map(map_name):
    safe_name = secure_filename(map_name)
    file_path = f'maps/custom/{safe_name}.json'
    if os.path.exists(file_path):
        return send_file(file_path, as_attachment=True, download_name=f'{safe_name}.json')
    return jsonify({"error": "Map not found"}), 404

@app.route('/api/upload_map', methods=['POST'])
def upload_map():
    try:
        if 'file' not in request.files:
            return jsonify({"error": "No file provided"}), 400
        
        file = request.files['file']
        if file.filename == '':
            return jsonify({"error": "No file selected"}), 400
        
        if file and file.filename.endswith('.json'):
            filename = secure_filename(file.filename)
            filepath = os.path.join('uploads', filename)
            file.save(filepath)
            
            with open(filepath, 'r', encoding='utf-8') as f:
                map_data = json.load(f)
            
            map_name = filename.replace('.json', '')
            if save_custom_map(map_name, map_data):
                os.remove(filepath)
                return jsonify({"success": True, "message": "Map uploaded successfully"})
            else:
                os.remove(filepath)
                return jsonify({"error": "Failed to save map"}), 500
        else:
            return jsonify({"error": "Invalid file type. Only .json files allowed"}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@socketio.on('connect')
def handle_connect():
    print(f"Клиент подключен: {request.sid}")

@socketio.on('disconnect')
def handle_disconnect():
    if request.sid in players:
        player = players[request.sid]
        room_code = player["room"]
        
        if room_code in rooms and request.sid in rooms[room_code]["players"]:
            del rooms[room_code]["players"][request.sid]
            
            if not rooms[room_code]["players"]:
                if room_code in rooms:
                    del rooms[room_code]
                if room_code in bodies:
                    del bodies[room_code]
                if room_code in sabotages:
                    del sabotages[room_code]
        
        del players[request.sid]

@socketio.on('create_lobby')
def handle_create_lobby(data):
    player_name = data.get('player_name', 'Player')[:15]
    map_name = data.get('map_name', 'Skeld')
    room_code = generate_room_code()
    
    # Выбираем и нормализуем карту
    selected_map = base_map
    if map_name in custom_maps:
        selected_map = custom_maps[map_name]
    
    normalized_map = normalize_map_data(selected_map)
    
    rooms[room_code] = {
        "players": {},
        "map": normalized_map,
        "game_started": False,
        "meeting": None,
        "impostor_count": 1,
        "created_at": time.time(),
        "map_name": map_name,
        "used_spawns": []  # Добавляем отслеживание использованных точек спавна
    }
    
    # Инициализация задач
    rooms[room_code]["map"]["tasks"] = []
    for task in normalized_map["tasks"]:
        new_task = task.copy()
        new_task["completed"] = False
        new_task["progress"] = 0
        new_task["active_player"] = None
        rooms[room_code]["map"]["tasks"].append(new_task)
    
    spawn_points = normalized_map["spawnPoints"]
    
    # Выбираем случайную свободную точку спавна
    available_spawns = [i for i in range(len(spawn_points)) if i not in rooms[room_code]["used_spawns"]]
    if not available_spawns:
        available_spawns = list(range(len(spawn_points)))  # Если все заняты, начинаем сначала
    
    spawn_index = random.choice(available_spawns) if available_spawns else 0
    rooms[room_code]["used_spawns"].append(spawn_index)
    
    spawn_point = spawn_points[spawn_index] if spawn_points else {"x": 300, "y": 200}
    
    players[request.sid] = {
        "room": room_code,
        "name": player_name,
        "color": f"hsl({random.randint(0, 360)}, 70%, 50%)",
        "role": "crewmate",
        "position": {"x": spawn_point["x"], "y": spawn_point["y"]},
        "is_alive": True,
        "is_ghost": False,
        "tasks_completed": 0,
        "in_vent": False
    }
    
    rooms[room_code]["players"][request.sid] = players[request.sid]
    join_room(room_code)
    
    emit('lobby_created', {'room_code': room_code, 'map_name': map_name})
    update_lobby(room_code)

@socketio.on('join_lobby')
def handle_join_lobby(data):
    room_code = data.get('room_code', '').upper()
    player_name = data.get('player_name', 'Player')[:15]
    
    if room_code not in rooms:
        emit('error', {'message': 'Комната не найдена'})
        return
    
    if len(rooms[room_code]["players"]) >= 10:
        emit('error', {'message': 'Комната заполнена'})
        return
    
    normalized_map = rooms[room_code]["map"]
    spawn_points = normalized_map["spawnPoints"]
    
    # Выбираем случайную свободную точку спавна
    available_spawns = [i for i in range(len(spawn_points)) if i not in rooms[room_code]["used_spawns"]]
    if not available_spawns:
        available_spawns = list(range(len(spawn_points)))  # Если все заняты, начинаем сначала
    
    spawn_index = random.choice(available_spawns) if available_spawns else 0
    rooms[room_code]["used_spawns"].append(spawn_index)
    
    spawn_point = spawn_points[spawn_index] if spawn_points else {"x": 300, "y": 200}
    
    players[request.sid] = {
        "room": room_code,
        "name": player_name,
        "color": f"hsl({random.randint(0, 360)}, 70%, 50%)",
        "role": "crewmate",
        "position": {"x": spawn_point["x"], "y": spawn_point["y"]},
        "is_alive": True,
        "is_ghost": False,
        "tasks_completed": 0,
        "in_vent": False
    }
    
    rooms[room_code]["players"][request.sid] = players[request.sid]
    join_room(room_code)
    
    emit('lobby_joined', {'room_code': room_code})
    update_lobby(room_code)

@socketio.on('start_game')
def handle_start_game():
    if request.sid in players:
        room_code = players[request.sid]["room"]
        if room_code in rooms:
            first_player = list(rooms[room_code]["players"].keys())[0]
            if request.sid == first_player and len(rooms[room_code]["players"]) > 1:
                rooms[room_code]["game_started"] = True
                bodies[room_code] = []
                sabotages[room_code] = {}  # Инициализируем саботажи для комнаты
                
                # Сброс состояний игроков
                for player in rooms[room_code]["players"].values():
                    player["is_alive"] = True
                    player["is_ghost"] = False
                    player["tasks_completed"] = 0
                    player["in_vent"] = False
                
                # Назначаем предателей
                player_ids = list(rooms[room_code]["players"].keys())
                num_impostors = min(rooms[room_code]["impostor_count"], len(player_ids) // 3)
                impostors = random.sample(player_ids, num_impostors)
                
                for sid in impostors:
                    rooms[room_code]["players"][sid]["role"] = "impostor"
                    players[sid]["role"] = "impostor"
                    emit('role_assigned', {'role': 'impostor'}, room=sid)
                
                # Для crewmates тоже отправляем роль
                for sid in player_ids:
                    if sid not in impostors:
                        emit('role_assigned', {'role': 'crewmate'}, room=sid)
                
                emit('game_started', serialize_game_state(room_code), room=room_code)

@socketio.on('player_move')
def handle_move(data):
    if request.sid not in players:
        return
    
    player = players[request.sid]
    room_code = player["room"]
    
    if room_code not in rooms or not rooms[room_code]["game_started"] or rooms[room_code].get("meeting"):
        return
    
    # Если игрок в вентиляции, не даем двигаться
    if player.get("in_vent", False):
        return
    
    normalized_map = rooms[room_code]["map"]
    
    # Используем фиксированную скорость
    move_x = data.get("x", 0)
    move_y = data.get("y", 0)
    
    new_x = player["position"]["x"] + move_x
    new_y = player["position"]["y"] + move_y
    
    map_width = normalized_map["width"]
    map_height = normalized_map["height"]
    
    # Проверка коллизий
    if not player.get("is_ghost", False):
        if check_collision(new_x, new_y, normalized_map["obstacles"]):
            return
    
    # Гарантируем, что игрок не выходит за границы карты
    player["position"]["x"] = max(15, min(new_x, map_width - 15))
    player["position"]["y"] = max(15, min(new_y, map_height - 15))
    
    emit('game_state', serialize_game_state(room_code), room=room_code)

@socketio.on('player_action')
def handle_action(data):
    if request.sid not in players:
        return
    
    player = players[request.sid]
    room_code = player["room"]
    action_type = data.get("type")
    
    if action_type == "task":
        handle_task_action(player, room_code)
    elif action_type == "kill":
        handle_kill_action(player, room_code)
    elif action_type == "report":
        handle_report_action(player, room_code, data.get("body_index"))
    elif action_type == "emergency":
        handle_emergency_action(player, room_code)
    elif action_type == "vent":
        handle_vent_action(player, room_code, data.get("vent_id"))
    elif action_type == "sabotage":
        handle_sabotage_action(player, room_code, data.get("sabotage_type"))

def handle_task_action(player, room_code):
    if player.get("is_ghost", False) or player.get("role") == "impostor":
        return
    
    # Проверяем, не выполняет ли игрок уже задание
    for task in rooms[room_code]["map"]["tasks"]:
        if task.get("active_player") == request.sid:
            return
    
    # Ищем ближайшее задание
    for task in rooms[room_code]["map"]["tasks"]:
        distance = math.sqrt(
            (player["position"]["x"] - task["x"])**2 + 
            (player["position"]["y"] - task["y"])**2
        )
        
        if distance < 50 and not task["completed"] and task["active_player"] is None:
            task["active_player"] = request.sid
            task["progress"] = 0
            
            emit('task_started', {
                'task_id': task['id'],
                'title': task.get('title', 'Задание'),
                'description': task.get('description', 'Выполните задание'),
                'duration': task.get('duration', 10),
                'gui_config': task.get('gui_config', {})
            }, room=request.sid)
            break

@socketio.on('task_progress')
def handle_task_progress(data):
    if request.sid not in players:
        return
    
    player = players[request.sid]
    room_code = player["room"]
    task_id = data.get("task_id")
    progress = data.get("progress", 0)
    
    for task in rooms[room_code]["map"]["tasks"]:
        if task["id"] == task_id and task["active_player"] == request.sid:
            task["progress"] = progress
            
            if progress >= 100:
                task["completed"] = True
                task["active_player"] = None
                player["tasks_completed"] = player.get("tasks_completed", 0) + 1
                emit('task_completed', {'task_id': task_id}, room=room_code)
            
            emit('game_state', serialize_game_state(room_code), room=room_code)
            break

@socketio.on('cancel_task')
def handle_cancel_task():
    if request.sid not in players:
        return
    
    player = players[request.sid]
    room_code = player["room"]
    
    for task in rooms[room_code]["map"]["tasks"]:
        if task.get("active_player") == request.sid:
            task["active_player"] = None
            task["progress"] = 0
            emit('task_cancelled', {'task_id': task['id']}, room=request.sid)
            break

def handle_kill_action(player, room_code):
    # Нельзя убивать во время голосования или если игрок не предатель/мертв
    if (player.get("role") != "impostor" or player.get("is_ghost", False) or 
        rooms[room_code].get("meeting") or player.get("in_vent", False)):
        return
    
    now = time.time()
    if request.sid in last_kill_time and now - last_kill_time[request.sid] < 15:
        emit('error', {'message': 'Убийство на перезарядке'}, room=request.sid)
        return
    
    for sid, target in rooms[room_code]["players"].items():
        if (sid != request.sid and target["role"] == "crewmate" and 
            target["is_alive"] and not target.get("is_ghost", False) and
            not target.get("in_vent", False)):
            
            distance = math.sqrt(
                (player["position"]["x"] - target["position"]["x"])**2 + 
                (player["position"]["y"] - target["position"]["y"])**2
            )
            
            if distance < 50:
                target["is_alive"] = False
                target["is_ghost"] = True
                players[sid]["is_alive"] = False
                players[sid]["is_ghost"] = True
                
                if room_code not in bodies:
                    bodies[room_code] = []
                
                bodies[room_code].append({
                    "position": dict(target["position"]),
                    "player_name": target["name"],
                    "reported": False
                })
                
                last_kill_time[request.sid] = now
                
                emit('player_killed', {
                    'victim': target["name"],
                    'killer': player["name"]
                }, room=room_code)
                
                emit('game_state', serialize_game_state(room_code), room=room_code)
                break

def handle_vent_action(player, room_code, vent_id):
    """Обработка использования вентиляции - ИСПРАВЛЕННАЯ ВЕРСИЯ"""
    if player.get("role") != "impostor" or player.get("is_ghost", False):
        return
    
    # Если игрок уже в вентиляции - выходим
    if player.get("in_vent", False):
        player["in_vent"] = False
        
        # Находим ближайшую вентиляцию для выхода
        nearest_vent = None
        min_distance = float('inf')
        
        for vent in rooms[room_code]["map"]["vents"]:
            distance = math.sqrt(
                (player["position"]["x"] - vent["x"])**2 + 
                (player["position"]["y"] - vent["y"])**2
            )
            if distance < min_distance:
                min_distance = distance
                nearest_vent = vent
        
        if nearest_vent:
            player["position"]["x"] = nearest_vent["x"]
            player["position"]["y"] = nearest_vent["y"]
        
        emit('vent_used', {
            'action': 'exit', 
            'player': player["name"],
            'vent_id': nearest_vent["id"] if nearest_vent else -1
        }, room=room_code)
        emit('game_state', serialize_game_state(room_code), room=room_code)
        return
    
    # Ищем указанную вентиляцию для входа
    target_vent = None
    for vent in rooms[room_code]["map"]["vents"]:
        if vent["id"] == vent_id:
            target_vent = vent
            break
    
    if not target_vent:
        return
    
    # Входим в вентиляцию
    player["in_vent"] = True
    
    emit('vent_used', {
        'action': 'enter', 
        'player': player["name"],
        'vent_id': vent_id
    }, room=room_code)
    
    # Телепортируемся к случайной связанной вентиляции
    if target_vent.get("connections"):
        connected_vents = [
            vent for vent in rooms[room_code]["map"]["vents"] 
            if vent["id"] in target_vent["connections"] and vent["group"] == target_vent["group"]
        ]
        
        if connected_vents:
            new_vent = random.choice(connected_vents)
            player["position"]["x"] = new_vent["x"]
            player["position"]["y"] = new_vent["y"]
    
    emit('game_state', serialize_game_state(room_code), room=room_code)

def handle_sabotage_action(player, room_code, sabotage_type):
    """Обработка саботажей"""
    if player.get("role") != "impostor" or player.get("is_ghost", False):
        return
    
    # Проверяем откат саботажей
    now = time.time()
    sabotage_key = f"{room_code}_sabotage"
    if sabotage_key in last_kill_time and now - last_kill_time[sabotage_key] < 30:
        emit('error', {'message': 'Саботаж на перезарядке'}, room=request.sid)
        return
    
    last_kill_time[sabotage_key] = now
    
    # Эмулируем различные типы саботажей
    sabotage_effects = {
        'lights': 'Отключено освещение',
        'oxygen': 'Утечка кислорода',
        'reactor': 'Перегрузка реактора', 
        'comms': 'Отключена связь'
    }
    
    effect_name = sabotage_effects.get(sabotage_type, 'Неизвестный саботаж')
    
    # Сохраняем активный саботаж
    if room_code not in sabotages:
        sabotages[room_code] = {}
    
    sabotages[room_code][sabotage_type] = {
        'type': sabotage_type,
        'name': effect_name,
        'start_time': now,
        'duration': 30  # 30 секунд длительность саботажа
    }
    
    emit('sabotage_triggered', {
        'type': sabotage_type,
        'name': effect_name,
        'duration': 30
    }, room=room_code)
    
    # Запускаем таймер завершения саботажа
    def end_sabotage():
        if room_code in sabotages and sabotage_type in sabotages[room_code]:
            del sabotages[room_code][sabotage_type]
            emit('sabotage_ended', {'type': sabotage_type}, room=room_code)
            emit('game_state', serialize_game_state(room_code), room=room_code)
    
    socketio.start_background_task(lambda: (
        time.sleep(30),
        end_sabotage()
    ))

def handle_report_action(player, room_code, body_index):
    if player.get("is_ghost", False):
        return
    
    if room_code not in bodies:
        return
    
    body = None
    if body_index is not None and body_index < len(bodies[room_code]):
        body = bodies[room_code][body_index]
    else:
        for i, body_item in enumerate(bodies[room_code]):
            if not body_item["reported"]:
                distance = math.sqrt(
                    (player["position"]["x"] - body_item["position"]["x"])**2 + 
                    (player["position"]["y"] - body_item["position"]["y"])**2
                )
                if distance < 50:
                    body = body_item
                    body_index = i
                    break
    
    if body and not body["reported"]:
        body["reported"] = True
        
        now = time.time()
        if room_code in meeting_cooldown and now - meeting_cooldown[room_code] < 30:
            emit('error', {'message': 'Собрание можно вызывать раз в 30 секунд'}, room=request.sid)
            return
        
        meeting_cooldown[room_code] = now
        
        rooms[room_code]["meeting"] = {
            "started_by": player["name"],
            "reason": "body_reported",
            "time_left": 15,
            "phase": "discussion"
        }
        
        emit('meeting_started', {
            'meeting': rooms[room_code]["meeting"],
            'players': serialize_game_state(room_code)["players"]
        }, room=room_code)

def handle_emergency_action(player, room_code):
    if player.get("is_ghost", False):
        return
    
    now = time.time()
    if room_code in meeting_cooldown and now - meeting_cooldown[room_code] < 30:
        emit('error', {'message': 'Собрание можно вызывать раз в 30 секунд'}, room=request.sid)
        return
    
    meeting_cooldown[room_code] = now
    
    rooms[room_code]["meeting"] = {
        "started_by": player["name"],
        "reason": "emergency",
        "time_left": 15,
        "phase": "discussion"
    }
    
    emit('meeting_started', {
        'meeting': rooms[room_code]["meeting"],
        'players': serialize_game_state(room_code)["players"]
    }, room=room_code)

@socketio.on('meeting_start')
def handle_meeting_start():

    if request.sid in players:
        player = players[request.sid]
        room_code = player["room"]
        
        if room_code in rooms and rooms[room_code]["meeting"]:
            rooms[room_code]["meeting"]["phase"] = "voting"
            rooms[room_code]["meeting"]["time_left"] = 30
            rooms[room_code]["meeting"]["votes"] = {}
            
            # Сбрасываем состояние вентиляций при начале собрания
            for p in rooms[room_code]["players"].values():
                p["in_vent"] = False
            
            emit('voting_started', {
                'meeting': rooms[room_code]["meeting"],
                'players': serialize_game_state(room_code)["players"]
            }, room=room_code)

@socketio.on('cast_vote')
def handle_cast_vote(data):
    if request.sid in players:
        player = players[request.sid]
        room_code = player["room"]
        target = data.get('target')
        
        if room_code in rooms and rooms[room_code]["meeting"]:
            rooms[room_code]["meeting"]["votes"][player["name"]] = target
            
            alive_players = [p for p in rooms[room_code]["players"].values() if p["is_alive"]]
            if len(rooms[room_code]["meeting"]["votes"]) >= len(alive_players):
                end_meeting(room_code)

def end_meeting(room_code):
    if room_code not in rooms or not rooms[room_code]["meeting"]:
        return
    
    # Сбрасываем откат убийств после собрания
    for sid in list(last_kill_time.keys()):
        if sid in rooms[room_code]["players"]:
            player = rooms[room_code]["players"][sid]
            if player["role"] == "impostor":
                last_kill_time[sid] = 0
    
    votes = rooms[room_code]["meeting"]["votes"]
    vote_count = {}
    
    for voter, target in votes.items():
        if target not in vote_count:
            vote_count[target] = 0
        vote_count[target] += 1
    
    max_votes = 0
    ejected = None
    
    for target, count in vote_count.items():
        if target != 'skip' and count > max_votes:
            max_votes = count
            ejected = target
    
    if ejected is None or max_votes <= len(votes) / 2:
        result = {'ejected': None, 'reason': 'Никто не был изгнан'}
    else:
        for sid, player in rooms[room_code]["players"].items():
            if player["name"] == ejected:
                player["is_alive"] = False
                player["is_ghost"] = True
                players[sid]["is_alive"] = False
                players[sid]["is_ghost"] = True
                break
        
        result = {'ejected': ejected, 'reason': f'{ejected} был изгнан'}
    
    rooms[room_code]["meeting"] = None
    check_win_conditions(room_code, after_meeting=True)
    emit('meeting_ended', result, room=room_code)

def check_win_conditions(room_code, after_meeting=False):
    if room_code not in rooms:
        return
    
    players_list = list(rooms[room_code]["players"].values())
    alive_players = [p for p in players_list if p["is_alive"]]
    impostors = [p for p in alive_players if p["role"] == "impostor"]
    crewmates = [p for p in alive_players if p["role"] == "crewmate"]
    
    # Предатели побеждают только после собрания, если убили всех
    if after_meeting and len(crewmates) == 0 and len(impostors) > 0:
        emit('game_over', {'winner': 'impostors'}, room=room_code)
        rooms[room_code]["game_started"] = False
        return
    
    if len(impostors) == 0:
        emit('game_over', {'winner': 'crewmates'}, room=room_code)
        rooms[room_code]["game_started"] = False
    elif len(impostors) >= len(crewmates) and not after_meeting:
        # Предатели убили достаточно, но ждем собрания
        pass
    else:
        # Проверяем завершение всех заданий
        total_tasks = len(rooms[room_code]["map"]["tasks"])
        completed_tasks = sum(1 for task in rooms[room_code]["map"]["tasks"] if task["completed"])
        if completed_tasks >= total_tasks and total_tasks > 0:
            emit('game_over', {'winner': 'crewmates'}, room=room_code)
            rooms[room_code]["game_started"] = False

# В функции end_meeting добавляем проверку после собрания
def update_lobby(room_code):
    if room_code in rooms:
        lobby_info = {
            "room_code": room_code,
            "players": [{"name": p["name"], "color": p["color"]} 
                       for p in rooms[room_code]["players"].values()],
            "game_started": rooms[room_code]["game_started"],
            "map_name": rooms[room_code]["map_name"]
        }
        emit('lobby_updated', lobby_info, room=room_code)

@socketio.on('editor_save_map')
def handle_editor_save_map(data):
    map_name = data.get('name', 'unnamed_map')
    map_data = data.get('data')
    
    if not map_name or not map_data:
        emit('editor_save_result', {'success': False, 'message': 'Invalid data'})
        return
    
    map_name = "".join(c for c in map_name if c.isalnum() or c in (' ', '-', '_')).rstrip()
    
    if save_custom_map(map_name, map_data):
        emit('editor_save_result', {'success': True, 'message': 'Map saved successfully'})
    else:
        emit('editor_save_result', {'success': False, 'message': 'Failed to save map'})

@socketio.on('editor_load_map')
def handle_editor_load_map(data):
    map_name = data.get('name')
    if map_name in custom_maps:
        emit('editor_load_result', {'success': True, 'data': custom_maps[map_name]})
    else:
        emit('editor_load_result', {'success': False, 'message': 'Map not found'})

@socketio.on('editor_list_maps')
def handle_editor_list_maps():
    emit('editor_maps_list', {'maps': list(custom_maps.keys())})

@socketio.on('upload_custom_map')
def handle_upload_custom_map(data):
    if request.sid not in players:
        emit('custom_map_error', {'message': 'Игрок не найден'})
        return
    
    player = players[request.sid]
    room_code = player["room"]
    
    room_players = list(rooms[room_code]["players"].keys())
    if room_players[0] != request.sid:
        emit('custom_map_error', {'message': 'Только хост может загружать карты'})
        return
    
    map_data = data.get('map_data')
    map_name = data.get('map_name', 'custom_map')
    
    if not map_data:
        emit('custom_map_error', {'message': 'Нет данных карты'})
        return
    
    try:
        normalized_map = normalize_map_data(map_data)
    except Exception as e:
        emit('custom_map_error', {'message': f'Ошибка в данных карты: {e}'})
        return
    
    rooms[room_code]["map"] = normalized_map
    rooms[room_code]["map_name"] = map_name
    
    # Инициализация задач
    rooms[room_code]["map"]["tasks"] = []
    for task in normalized_map["tasks"]:
        new_task = task.copy()
        new_task["completed"] = False
        new_task["progress"] = 0
        new_task["active_player"] = None
        rooms[room_code]["map"]["tasks"].append(new_task)
    
    emit('custom_map_uploaded', {'map_name': map_name}, room=room_code)
    update_lobby(room_code)

@socketio.on('vent_used')
def handle_vent_used(data):
    """Обработка использования вентиляции (для истории)"""
    room_code = data.get('room_code')
    if room_code in rooms:
        emit('vent_used', data, room=room_code)

if __name__ == '__main__':
    print("Сервер запущен на http://localhost:5000")
    print("Редактор карт доступен по адресу http://localhost:5000/editor")
    socketio.run(app, host='0.0.0.0', port=5000, debug=True)
