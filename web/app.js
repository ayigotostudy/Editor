// WebSocket连接和状态管理
class WebSocketManager {
    constructor() {
        this.ws = null;
        this.isConnected = false;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.heartbeatInterval = null;
        this.username = '';
    }

    connect(username) {
        if (this.isConnected) {
            console.log('已经连接');
            return;
        }

        this.username = username;
        // 根据后端配置，WebSocket端点可能是 /ws 或其他路径
        // 这里使用 ws://localhost:9090/ws，如果路径不同需要修改
        const wsUrl = `ws://localhost:9090/ws?name=${encodeURIComponent(username)}`;
        
        try {
            this.ws = new WebSocket(wsUrl);
            
            this.ws.onopen = () => {
                console.log('WebSocket连接成功');
                this.isConnected = true;
                this.reconnectAttempts = 0;
                this.startHeartbeat();
                updateUI(true);
            };

            this.ws.onmessage = (event) => {
                this.handleMessage(event.data);
            };

            this.ws.onerror = (error) => {
                console.error('WebSocket错误:', error);
            };

            this.ws.onclose = () => {
                console.log('WebSocket连接关闭');
                this.isConnected = false;
                this.stopHeartbeat();
                updateUI(false);
                
                // 自动重连
                if (this.reconnectAttempts < this.maxReconnectAttempts) {
                    this.reconnectAttempts++;
                    console.log(`尝试重连 (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
                    setTimeout(() => this.connect(username), 2000);
                }
            };
        } catch (error) {
            console.error('连接失败:', error);
        }
    }

    disconnect() {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
        this.isConnected = false;
        this.stopHeartbeat();
        // 停止画布的发送定时器
        if (canvasManager) {
            canvasManager.stopSendTimer();
        }
        updateUI(false);
    }

    sendMessage(type, content) {
        if (!this.isConnected || !this.ws) {
            console.warn('WebSocket未连接');
            return;
        }

        const message = {
            type: type,
            content: content,
            from: this.username,
            to: ''
        };

        try {
            this.ws.send(JSON.stringify(message));
        } catch (error) {
            console.error('发送消息失败:', error);
        }
    }

    handleMessage(data) {
        try {
            // 处理心跳响应
            if (data === 'pong' || data === '{"type":"pong"}') {
                return;
            }

            const message = JSON.parse(data);
            console.log('收到WebSocket消息:', message);
            
            // 处理广播消息
            if (message.type === 1 && message.content) {
                try {
                    let content;
                    if (typeof message.content === 'string') {
                        content = JSON.parse(message.content);
                    } else {
                        content = message.content;
                    }
                    
                    console.log('解析后的content:', content);
                    
                    // 支持新格式（shapes数组）和旧格式（pen对象）
                    if (content && (content.shapes || content.pen)) {
                        console.log('准备绘制，消息来源:', message.from, '当前用户:', this.username);
                        console.log('content.shapes:', content.shapes);
                        console.log('content.pen:', content.pen);
                        canvasManager.applyRemoteDraw(content);
                    } else {
                        console.warn('消息格式不正确:', {
                            hasContent: !!content,
                            hasShapes: !!(content && content.shapes),
                            hasPen: !!(content && content.pen),
                            content: content
                        });
                    }
                } catch (parseError) {
                    console.error('解析content失败:', parseError, '原始content:', message.content);
                }
            } else {
                console.log('不是广播消息或缺少content，type:', message.type, 'hasContent:', !!message.content);
            }
        } catch (error) {
            console.error('处理消息失败:', error, data);
        }
    }

    startHeartbeat() {
        // 每30秒发送一次心跳
        this.heartbeatInterval = setInterval(() => {
            if (this.isConnected) {
                this.sendMessage(0, '');
            }
        }, 30000);
    }

    stopHeartbeat() {
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = null;
        }
    }
}

// 画布管理器
class CanvasManager {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        this.ctx = this.canvas.getContext('2d');
        this.isDrawing = false;
        this.currentPath = [];
        this.version = 0;
        this.pageId = 1;
        this.sendTimer = null; // 定时发送定时器
        this.pendingPath = []; // 待发送的路径点
        this.shapes = new Map(); // 存储所有图元，key为图元ID
        this.currentShapeId = null; // 当前正在绘制的图元ID
        this.startPoint = null; // 绘制起始点（用于矩形等）
        this.selectedShapeId = null; // 当前选中的图元ID
        this.isSelecting = false; // 是否在选择模式
        
        // 设置画布大小
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());
        
        // 初始化画布
        this.ctx.lineCap = 'round';
        this.ctx.lineJoin = 'round';
        
        // 绑定事件
        this.setupEvents();
    }

    resizeCanvas() {
        const container = this.canvas.parentElement;
        const maxWidth = container.clientWidth - 40;
        const maxHeight = window.innerHeight - 400;
        
        this.canvas.width = Math.min(1200, maxWidth);
        this.canvas.height = Math.min(600, maxHeight);
        
        // 重新绘制（如果需要）
        this.redraw();
    }

    setupEvents() {
        // 鼠标事件
        this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
        this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.canvas.addEventListener('mouseup', () => this.handleMouseUp());
        this.canvas.addEventListener('mouseleave', () => this.handleMouseUp());
        this.canvas.addEventListener('click', (e) => this.handleClick(e));

        // 触摸事件
        this.canvas.addEventListener('touchstart', (e) => {
            e.preventDefault();
            const touch = e.touches[0];
            const mouseEvent = new MouseEvent('mousedown', {
                clientX: touch.clientX,
                clientY: touch.clientY
            });
            this.canvas.dispatchEvent(mouseEvent);
        });

        this.canvas.addEventListener('touchmove', (e) => {
            e.preventDefault();
            const touch = e.touches[0];
            const mouseEvent = new MouseEvent('mousemove', {
                clientX: touch.clientX,
                clientY: touch.clientY
            });
            this.canvas.dispatchEvent(mouseEvent);
        });

        this.canvas.addEventListener('touchend', (e) => {
            e.preventDefault();
            const mouseEvent = new MouseEvent('mouseup', {});
            this.canvas.dispatchEvent(mouseEvent);
        });
    }

    getCanvasCoordinates(e) {
        const rect = this.canvas.getBoundingClientRect();
        return {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
    }
    
    handleMouseDown(e) {
        const toolType = document.getElementById('toolType').value;
        
        if (toolType === 'select') {
            // 选择模式：检查是否点击了图元
            const clickedShapeId = this.getShapeAtPoint(this.getCanvasCoordinates(e));
            if (clickedShapeId) {
                this.selectShape(clickedShapeId);
                this.isSelecting = true;
                this.dragStartPoint = this.getCanvasCoordinates(e);
                this.dragStartShape = JSON.parse(JSON.stringify(this.shapes.get(clickedShapeId)));
            } else {
                this.deselectShape();
            }
            return;
        }
        
        // 绘制模式
        this.startDraw(e);
    }
    
    handleMouseMove(e) {
        const toolType = document.getElementById('toolType').value;
        
        if (toolType === 'select' && this.isSelecting && this.selectedShapeId) {
            // 拖拽图元
            const coords = this.getCanvasCoordinates(e);
            const dx = coords.x - this.dragStartPoint.x;
            const dy = coords.y - this.dragStartPoint.y;
            
            const shape = this.shapes.get(this.selectedShapeId);
            if (shape && shape.attr) {
                // 更新位置
                if (shape.attr.x !== undefined) {
                    shape.attr.x = this.dragStartShape.attr.x + dx;
                }
                if (shape.attr.y !== undefined) {
                    shape.attr.y = this.dragStartShape.attr.y + dy;
                }
                
                // 更新points（如果是pen）
                if (shape.event.value === 'pen' && shape.attr.points) {
                    shape.attr.points = this.dragStartShape.attr.points.map(p => ({
                        x: p.x + dx,
                        y: p.y + dy
                    }));
                }
                
                this.shapes.set(this.selectedShapeId, shape);
                this.redraw();
                this.updatePropertyPanel();
            }
            return;
        }
        
        // 绘制模式
        this.draw(e);
    }
    
    handleMouseUp() {
        const toolType = document.getElementById('toolType').value;
        
        if (toolType === 'select' && this.isSelecting) {
            // 选择模式：结束拖拽，发送更新
            if (this.selectedShapeId) {
                this.sendAllShapes();
            }
            this.isSelecting = false;
            return;
        }
        
        // 绘制模式
        this.endDraw();
    }
    
    handleClick(e) {
        const toolType = document.getElementById('toolType').value;
        if (toolType === 'select') {
            // 点击选择图元（已在handleMouseDown中处理）
            return;
        }
    }

    startDraw(e) {
        this.isDrawing = true;
        const coords = this.getCanvasCoordinates(e);
        this.startPoint = coords;
        const toolType = document.getElementById('toolType').value;
        
        // 生成图元ID
        this.currentShapeId = `shape_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        
        if (toolType === 'pen') {
            this.currentPath = [coords];
            this.pendingPath = [coords];
            // 启动定时发送（每1秒发送一次）
            this.startSendTimer();
        } else {
            // 矩形类工具，不需要定时发送，在endDraw时发送
            this.currentPath = [coords];
        }
    }

    draw(e) {
        if (!this.isDrawing) return;

        const coords = this.getCanvasCoordinates(e);
        const toolType = document.getElementById('toolType').value;

        if (toolType === 'pen') {
            this.currentPath.push(coords);
            this.pendingPath.push(coords);
            // 本地绘制
            this.drawPath(this.currentPath);
        } else {
            // 矩形类工具，实时预览
            this.currentPath = [this.startPoint, coords];
            this.redraw(); // 重绘画布
            this.drawShape(toolType, this.startPoint, coords);
        }
    }

    endDraw() {
        if (!this.isDrawing) return;
        
        this.isDrawing = false;
        const toolType = document.getElementById('toolType').value;
        
        // 停止定时器
        this.stopSendTimer();
        
        if (toolType === 'pen') {
            // 立即发送最终路径
            if (this.pendingPath.length > 0) {
                this.sendShapeData('pen', this.pendingPath);
                this.pendingPath = [];
            }
            this.currentPath = [];
        } else {
            // 矩形类工具，发送最终图元
            if (this.currentPath.length === 2) {
                this.sendShapeData(toolType, this.currentPath);
            }
            this.currentPath = [];
        }
        
        this.startPoint = null;
        this.currentShapeId = null;
    }
    
    startSendTimer() {
        // 清除之前的定时器
        this.stopSendTimer();
        
        // 每1秒发送一次
        this.sendTimer = setInterval(() => {
            if (this.pendingPath.length > 0) {
                const pathToSend = [...this.pendingPath]; // 复制路径
                // 更新当前图元的points
                if (this.currentShapeId && this.shapes.has(this.currentShapeId)) {
                    const shape = this.shapes.get(this.currentShapeId);
                    shape.attr.points = pathToSend;
                    shape.timestamp = Date.now();
                    this.shapes.set(this.currentShapeId, shape);
                }
                // 发送所有图元
                this.sendAllShapes();
                this.pendingPath = []; // 清空待发送路径
            }
        }, 1000); // 1秒
    }
    
    sendAllShapes() {
        // 发送所有图元
        if (this.shapes.size === 0) return;
        
        this.pageId = parseInt(document.getElementById('pageId').value) || 1;
        const pageData = {
            id: this.pageId,
            shapes: Array.from(this.shapes.values())
        };
        
        const messageContent = JSON.stringify(pageData);
        console.log('发送所有图元，数量:', this.shapes.size);
        wsManager.sendMessage(1, messageContent);
    }
    
    stopSendTimer() {
        if (this.sendTimer) {
            clearInterval(this.sendTimer);
            this.sendTimer = null;
        }
    }

    drawPath(path, color = null, size = null) {
        if (path.length < 2) return;

        const currentColor = color || document.getElementById('colorPicker').value;
        const currentSize = size || parseInt(document.getElementById('widthSlider').value);

        this.ctx.strokeStyle = currentColor;
        this.ctx.lineWidth = currentSize;

        this.ctx.beginPath();
        this.ctx.moveTo(path[0].x, path[0].y);

        for (let i = 1; i < path.length; i++) {
            this.ctx.lineTo(path[i].x, path[i].y);
        }

        this.ctx.stroke();
    }
    
    drawShape(shapeType, startPoint, endPoint) {
        const color = document.getElementById('colorPicker').value;
        const width = parseInt(document.getElementById('widthSlider').value);
        const length = parseInt(document.getElementById('lengthSlider').value);
        
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = width;
        this.ctx.beginPath();
        
        if (shapeType === 'rectangle') {
            const x = Math.min(startPoint.x, endPoint.x);
            const y = Math.min(startPoint.y, endPoint.y);
            const w = Math.abs(endPoint.x - startPoint.x);
            const h = Math.abs(endPoint.y - startPoint.y);
            this.ctx.rect(x, y, w, h);
        } else if (shapeType === 'square') {
            const size = Math.max(
                Math.abs(endPoint.x - startPoint.x),
                Math.abs(endPoint.y - startPoint.y)
            );
            const x = startPoint.x < endPoint.x ? startPoint.x : startPoint.x - size;
            const y = startPoint.y < endPoint.y ? startPoint.y : startPoint.y - size;
            this.ctx.rect(x, y, size, size);
        }
        
        this.ctx.stroke();
    }
    
    redraw() {
        console.log('开始重绘画布，图元数量:', this.shapes.size);
        if (this.shapes.size === 0) {
            console.log('没有图元需要绘制');
            // 清空画布
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            return;
        }
        
        // 清空画布
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        console.log('画布已清空，尺寸:', this.canvas.width, 'x', this.canvas.height);
        
        // 重绘所有已保存的图元
        let drawnCount = 0;
        this.shapes.forEach((shape, id) => {
            try {
                console.log('绘制图元:', id, shape);
                this.drawShapeFromData(shape);
                
                // 如果是选中的图元，绘制选中框
                if (id === this.selectedShapeId) {
                    this.drawSelectionBox(shape);
                }
                
                drawnCount++;
                console.log('✓ 图元绘制成功:', id);
            } catch (error) {
                console.error('✗ 绘制图元失败:', error, '图元ID:', id, '图元数据:', shape);
            }
        });
        console.log('重绘完成，已绘制图元数量:', drawnCount, '/', this.shapes.size);
    }
    
    // 获取指定点的图元
    getShapeAtPoint(point) {
        // 从后往前遍历（后绘制的在上层）
        const shapesArray = Array.from(this.shapes.entries()).reverse();
        
        for (const [id, shape] of shapesArray) {
            if (this.isPointInShape(point, shape)) {
                return id;
            }
        }
        return null;
    }
    
    // 判断点是否在图元内
    isPointInShape(point, shape) {
        const { event, attr } = shape;
        const shapeType = event.value;
        
        if (shapeType === 'pen') {
            // 对于路径，检查点是否在路径附近（5像素内）
            if (attr.points && attr.points.length > 0) {
                for (let i = 0; i < attr.points.length - 1; i++) {
                    const p1 = attr.points[i];
                    const p2 = attr.points[i + 1];
                    const dist = this.pointToLineDistance(point, p1, p2);
                    if (dist < 5) return true;
                }
            }
        } else if (shapeType === 'rectangle' || shapeType === 'square') {
            // 矩形/正方形：检查点是否在矩形内
            if (attr.x !== undefined && attr.y !== undefined) {
                const width = attr.width || attr.length || 100;
                const height = attr.height || attr.length || 100;
                if (point.x >= attr.x && point.x <= attr.x + width &&
                    point.y >= attr.y && point.y <= attr.y + height) {
                    return true;
                }
            }
        }
        return false;
    }
    
    // 计算点到线段的距离
    pointToLineDistance(point, lineStart, lineEnd) {
        const A = point.x - lineStart.x;
        const B = point.y - lineStart.y;
        const C = lineEnd.x - lineStart.x;
        const D = lineEnd.y - lineStart.y;
        
        const dot = A * C + B * D;
        const lenSq = C * C + D * D;
        let param = -1;
        if (lenSq !== 0) param = dot / lenSq;
        
        let xx, yy;
        if (param < 0) {
            xx = lineStart.x;
            yy = lineStart.y;
        } else if (param > 1) {
            xx = lineEnd.x;
            yy = lineEnd.y;
        } else {
            xx = lineStart.x + param * C;
            yy = lineStart.y + param * D;
        }
        
        const dx = point.x - xx;
        const dy = point.y - yy;
        return Math.sqrt(dx * dx + dy * dy);
    }
    
    // 绘制选中框
    drawSelectionBox(shape) {
        const { event, attr } = shape;
        const shapeType = event.value;
        
        this.ctx.save();
        this.ctx.strokeStyle = '#0066ff';
        this.ctx.lineWidth = 2;
        this.ctx.setLineDash([5, 5]);
        
        if (shapeType === 'pen' && attr.points && attr.points.length > 0) {
            // 计算路径的边界框
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            attr.points.forEach(p => {
                minX = Math.min(minX, p.x);
                minY = Math.min(minY, p.y);
                maxX = Math.max(maxX, p.x);
                maxY = Math.max(maxY, p.y);
            });
            this.ctx.strokeRect(minX - 5, minY - 5, maxX - minX + 10, maxY - minY + 10);
        } else if (shapeType === 'rectangle' || shapeType === 'square') {
            const width = attr.width || attr.length || 100;
            const height = attr.height || attr.length || 100;
            this.ctx.strokeRect(attr.x - 5, attr.y - 5, width + 10, height + 10);
        }
        
        this.ctx.restore();
    }
    
    // 选中图元
    selectShape(shapeId) {
        this.selectedShapeId = shapeId;
        this.updatePropertyPanel();
        document.getElementById('deleteBtn').style.display = 'inline-block';
        this.redraw();
    }
    
    // 取消选中
    deselectShape() {
        this.selectedShapeId = null;
        document.getElementById('propertyPanel').style.display = 'none';
        document.getElementById('deleteBtn').style.display = 'none';
        this.redraw();
    }
    
    // 更新属性面板
    updatePropertyPanel() {
        if (!this.selectedShapeId) return;
        
        const shape = this.shapes.get(this.selectedShapeId);
        if (!shape) return;
        
        const { event, attr } = shape;
        const shapeType = event.value;
        
        document.getElementById('propertyPanel').style.display = 'block';
        
        // 根据图元类型显示不同的属性
        if (shapeType === 'pen') {
            // 画笔：显示颜色和宽度，计算边界框
            if (attr.points && attr.points.length > 0) {
                let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                attr.points.forEach(p => {
                    minX = Math.min(minX, p.x);
                    minY = Math.min(minY, p.y);
                    maxX = Math.max(maxX, p.x);
                    maxY = Math.max(maxY, p.y);
                });
                document.getElementById('propX').value = Math.round(minX);
                document.getElementById('propY').value = Math.round(minY);
                document.getElementById('propWidth').value = Math.round(maxX - minX);
                document.getElementById('propHeight').value = Math.round(maxY - minY);
            }
        } else if (shapeType === 'rectangle' || shapeType === 'square') {
            // 矩形/正方形：显示位置和尺寸
            if (attr.x !== undefined) {
                document.getElementById('propX').value = attr.x;
            }
            if (attr.y !== undefined) {
                document.getElementById('propY').value = attr.y;
            }
            if (attr.width !== undefined) {
                document.getElementById('propWidth').value = attr.width;
            } else if (attr.length !== undefined && shapeType === 'square') {
                document.getElementById('propWidth').value = attr.length;
            }
            if (attr.height !== undefined) {
                document.getElementById('propHeight').value = attr.height;
            } else if (attr.length !== undefined && shapeType === 'square') {
                document.getElementById('propHeight').value = attr.length;
            }
        }
        
        // 颜色和宽度（所有图元都有）
        if (attr.color !== undefined) {
            document.getElementById('propColor').value = attr.color;
        }
    }
    
    // 更新图元属性
    updateShapeProperties() {
        if (!this.selectedShapeId) return;
        
        const shape = this.shapes.get(this.selectedShapeId);
        if (!shape) return;
        
        const shapeType = shape.event.value;
        const x = parseFloat(document.getElementById('propX').value);
        const y = parseFloat(document.getElementById('propY').value);
        const width = parseFloat(document.getElementById('propWidth').value);
        const height = parseFloat(document.getElementById('propHeight').value);
        const color = document.getElementById('propColor').value;
        
        if (shapeType === 'pen') {
            // 画笔：移动所有点
            if (!isNaN(x) && !isNaN(y) && shape.attr.points && shape.attr.points.length > 0) {
                // 计算当前边界框
                let minX = Infinity, minY = Infinity;
                shape.attr.points.forEach(p => {
                    minX = Math.min(minX, p.x);
                    minY = Math.min(minY, p.y);
                });
                
                // 计算偏移量
                const dx = x - minX;
                const dy = y - minY;
                
                // 移动所有点
                shape.attr.points = shape.attr.points.map(p => ({
                    x: p.x + dx,
                    y: p.y + dy
                }));
            }
            // 更新颜色和宽度
            if (color) shape.attr.color = color;
            if (!isNaN(width)) shape.attr.width = width;
        } else if (shapeType === 'rectangle') {
            // 矩形：更新位置和尺寸
            if (!isNaN(x)) shape.attr.x = x;
            if (!isNaN(y)) shape.attr.y = y;
            if (!isNaN(width)) shape.attr.width = width;
            if (!isNaN(height)) shape.attr.height = height;
            if (color) shape.attr.color = color;
        } else if (shapeType === 'square') {
            // 正方形：更新位置和尺寸（保持正方形）
            if (!isNaN(x)) shape.attr.x = x;
            if (!isNaN(y)) shape.attr.y = y;
            const size = !isNaN(width) ? width : (!isNaN(height) ? height : shape.attr.length);
            shape.attr.length = size;
            if (color) shape.attr.color = color;
        }
        
        shape.timestamp = Date.now();
        this.shapes.set(this.selectedShapeId, shape);
        
        // 重绘并发送更新
        this.redraw();
        this.sendAllShapes();
    }
    
    // 删除选中的图元
    deleteSelectedShape() {
        if (!this.selectedShapeId) return;
        
        if (confirm('确定要删除这个图元吗？')) {
            this.shapes.delete(this.selectedShapeId);
            this.selectedShapeId = null;
            document.getElementById('propertyPanel').style.display = 'none';
            document.getElementById('deleteBtn').style.display = 'none';
            
            // 重绘并发送更新
            this.redraw();
            this.sendAllShapes();
        }
    }
    
    drawShapeFromData(shape) {
        if (!shape || !shape.event || !shape.attr) {
            console.warn('图元数据不完整:', shape);
            return;
        }
        
        const { event, attr } = shape;
        const shapeType = event.value;
        
        if (!shapeType) {
            console.warn('图元类型为空:', shape);
            return;
        }
        
        this.ctx.strokeStyle = attr.color || '#000000';
        this.ctx.lineWidth = attr.width || 5;
        this.ctx.beginPath();
        
        if (shapeType === 'pen') {
            // 绘制路径
            if (attr.points && Array.isArray(attr.points) && attr.points.length > 1) {
                this.ctx.moveTo(attr.points[0].x, attr.points[0].y);
                for (let i = 1; i < attr.points.length; i++) {
                    this.ctx.lineTo(attr.points[i].x, attr.points[i].y);
                }
            } else {
                console.warn('pen图元缺少有效的points:', attr);
                return;
            }
        } else if (shapeType === 'rectangle') {
            // 检查必要的属性
            if (attr.x !== undefined && attr.y !== undefined) {
                const width = attr.width || attr.length || 100;
                const height = attr.height || attr.length || 100;
                this.ctx.rect(attr.x, attr.y, width, height);
            } else {
                console.warn('rectangle图元缺少必要的属性 (x, y):', attr);
                return;
            }
        } else if (shapeType === 'square') {
            if (attr.x !== undefined && attr.y !== undefined && attr.length !== undefined) {
                const size = attr.length;
                this.ctx.rect(attr.x, attr.y, size, size);
            } else {
                console.warn('square图元缺少必要的属性:', attr);
                return;
            }
        } else {
            console.warn('未知的图元类型:', shapeType);
            return;
        }
        
        this.ctx.stroke();
    }

    sendDrawData(pathToSend = null) {
        // 兼容旧代码，调用新的sendShapeData
        const path = pathToSend || this.currentPath;
        if (path.length > 0) {
            this.sendShapeData('pen', path);
        }
    }
    
    sendShapeData(shapeType, data) {
        // data可能是路径点数组（pen）或两个点（rectangle/square）
        if (!data || (Array.isArray(data) && data.length === 0)) return;
        
        const color = document.getElementById('colorPicker').value;
        const width = parseInt(document.getElementById('widthSlider').value);
        const length = parseInt(document.getElementById('lengthSlider').value);
        this.pageId = parseInt(document.getElementById('pageId').value) || 1;
        
        // 构造图元数据
        let attr = {
            color: color,
            width: width,
            length: length
        };
        
        if (shapeType === 'pen') {
            // 画笔：points数组
            attr.points = data;
        } else if (shapeType === 'rectangle' || shapeType === 'square') {
            // 矩形/正方形：起点和终点
            attr.x = Math.min(data[0].x, data[1].x);
            attr.y = Math.min(data[0].y, data[1].y);
            if (shapeType === 'rectangle') {
                attr.width = Math.abs(data[1].x - data[0].x);
                attr.height = Math.abs(data[1].y - data[0].y);
            } else {
                // 正方形
                const size = Math.max(
                    Math.abs(data[1].x - data[0].x),
                    Math.abs(data[1].y - data[0].y)
                );
                attr.length = size;
            }
        }
        
        const shape = {
            id: this.currentShapeId || `shape_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            event: {
                value: shapeType
            },
            attr: attr,
            timestamp: Date.now()
        };
        
        // 保存到本地
        this.shapes.set(shape.id, shape);
        
        // 发送所有图元（全量更新）
        this.sendAllShapes();
    }

    applyRemoteDraw(content) {
        console.log('applyRemoteDraw 被调用，content类型:', typeof content, 'content:', content);
        
        if (!content) {
            console.warn('远程绘制数据为空');
            return;
        }
        
        // 如果content是字符串，需要解析
        if (typeof content === 'string') {
            try {
                content = JSON.parse(content);
                console.log('解析字符串后的content:', content);
            } catch (e) {
                console.error('解析content字符串失败:', e);
                return;
            }
        }
        
        // 只在同一页面时处理
        if (content.id !== undefined && content.id !== this.pageId) {
            console.log('页面ID不匹配，跳过:', content.id, '当前:', this.pageId);
            return;
        }
        
        // 新格式：支持图元数组
        if (content.shapes && Array.isArray(content.shapes)) {
            console.log('收到图元数组，数量:', content.shapes.length);
            console.log('图元数组详情:', JSON.stringify(content.shapes, null, 2));
            // 更新所有图元
            let updatedCount = 0;
            content.shapes.forEach((shape, index) => {
                console.log(`处理图元 ${index + 1}:`, shape);
                if (shape && shape.id && shape.event && shape.attr) {
                    // 更新或添加图元
                    this.shapes.set(shape.id, shape);
                    updatedCount++;
                    console.log(`✓ 图元 ${index + 1}: id=${shape.id}, type=${shape.event.value}`);
                } else {
                    console.warn('✗ 图元数据不完整:', shape, {
                        hasId: !!shape?.id,
                        hasEvent: !!shape?.event,
                        hasAttr: !!shape?.attr
                    });
                }
            });
            console.log('更新了', updatedCount, '个图元，当前总图元数:', this.shapes.size);
            // 重绘画布
            console.log('准备重绘画布...');
            this.redraw();
            console.log('远程图元更新完成');
            return;
        }
        
        // 兼容旧格式：pen对象
        if (content.pen) {
            const pen = content.pen;
            if (pen.points && Array.isArray(pen.points) && pen.points.length > 0) {
                try {
                    this.drawPath(pen.points, pen.color, pen.size);
                    console.log('远程路径绘制完成（旧格式）');
                } catch (error) {
                    console.error('绘制远程路径失败:', error);
                }
            }
            return;
        }
        
        console.warn('未知的数据格式:', content);
    }

    clear() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.version = 0;
        this.currentPath = [];
        this.pendingPath = [];
        this.shapes.clear(); // 清空所有图元
        this.stopSendTimer();
        document.getElementById('version').textContent = '0';
    }
}

// UI更新函数
function updateUI(connected) {
    const connectBtn = document.getElementById('connectBtn');
    const disconnectBtn = document.getElementById('disconnectBtn');
    const status = document.getElementById('status');
    const usernameInput = document.getElementById('username');

    if (connected) {
        connectBtn.disabled = true;
        disconnectBtn.disabled = false;
        usernameInput.disabled = true;
        status.textContent = '已连接';
        status.className = 'status connected';
    } else {
        connectBtn.disabled = false;
        disconnectBtn.disabled = true;
        usernameInput.disabled = false;
        status.textContent = '未连接';
        status.className = 'status disconnected';
    }
}

// 初始化
let wsManager;
let canvasManager;

document.addEventListener('DOMContentLoaded', () => {
    // 初始化WebSocket管理器
    wsManager = new WebSocketManager();

    // 初始化画布管理器
    canvasManager = new CanvasManager('canvas');

    // 连接按钮
    document.getElementById('connectBtn').addEventListener('click', () => {
        const username = document.getElementById('username').value.trim();
        if (!username) {
            alert('请输入用户名');
            return;
        }
        wsManager.connect(username);
    });

    // 断开按钮
    document.getElementById('disconnectBtn').addEventListener('click', () => {
        wsManager.disconnect();
    });

    // 清空按钮
    document.getElementById('clearBtn').addEventListener('click', () => {
        if (confirm('确定要清空画布吗？')) {
            canvasManager.clear();
        }
    });

    // 宽度显示
    const widthSlider = document.getElementById('widthSlider');
    const widthValue = document.getElementById('widthValue');
    widthSlider.addEventListener('input', (e) => {
        widthValue.textContent = e.target.value;
    });
    
    // 长度显示
    const lengthSlider = document.getElementById('lengthSlider');
    const lengthValue = document.getElementById('lengthValue');
    lengthSlider.addEventListener('input', (e) => {
        lengthValue.textContent = e.target.value;
    });

    // 页面ID变化时重置版本
    document.getElementById('pageId').addEventListener('change', () => {
        canvasManager.version = 0;
        canvasManager.deselectShape();
        document.getElementById('version').textContent = '0';
    });
    
    // 工具类型变化
    document.getElementById('toolType').addEventListener('change', (e) => {
        if (e.target.value !== 'select') {
            canvasManager.deselectShape();
        }
    });
    
    // 更新属性按钮
    document.getElementById('updateBtn').addEventListener('click', () => {
        canvasManager.updateShapeProperties();
    });
    
    // 删除按钮
    document.getElementById('deleteBtn').addEventListener('click', () => {
        canvasManager.deleteSelectedShape();
    });
});

