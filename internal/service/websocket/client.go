package websocket

import (
	"encoding/json"
	"fmt"
	"runtime/debug"
	"sync"
	"time"

	"tuyuan/logs"
	"tuyuan/types/model"

	"github.com/gorilla/websocket"
)

type Client struct {
    Name       string
    Addr       string
    Send       chan []byte
    Conn       *websocket.Conn
    Login_time time.Time
    exit       chan struct{}    // 使用空结构体
    exitOnce   sync.Once        // 确保只关闭一次
    wg         sync.WaitGroup   // 等待goroutine退出
}

func NewClient(name string, addr string, conn *websocket.Conn) *Client {
    client := &Client{
        Name:       name,
        Addr:       addr,
        Send:       make(chan []byte, 100),
        Conn:       conn,
        Login_time: time.Now(),
        exit:       make(chan struct{}),
    }
    
    // 启动读写goroutine
    client.wg.Add(2)
    go client.writePump()
    go client.readPump()
    
    // 启动超时检测
    client.wg.Add(1)
    go client.timeoutMonitor()
    
    return client
}

// 修正：写goroutine
func (c *Client) writePump() {
    defer c.wg.Done()
    defer func() {
        if r := recover(); r != nil {
            logs.SugarLogger.Error("writePump发生panic", "error", r, "stack", debug.Stack())
        }
        c.safeClose()
    }()
    
    for {
        select {
        case msg, ok := <-c.Send:
            if !ok {
                // 通道关闭，发送关闭消息
                c.Conn.WriteMessage(websocket.CloseMessage, []byte{})
                return
            }
            
            if err := c.Conn.WriteMessage(websocket.TextMessage, msg); err != nil {
                logs.SugarLogger.Error("写入消息失败", "error", err)
                return
            }
        case <-c.exit:
            return
        }
    }
}

// 修正：读goroutine
func (c *Client) readPump() {
    defer c.wg.Done()
    defer c.safeClose()
    
    for {
        select {
        case <-c.exit:
            return
        default:
            _, message, err := c.Conn.ReadMessage()
            if err != nil {
                if websocket.IsUnexpectedCloseError(err, 
                    websocket.CloseGoingAway, 
                    websocket.CloseAbnormalClosure,  
                    websocket.CloseNoStatusReceived) {
                    logs.SugarLogger.Error("读取消息错误", "error", err)
                }
                return
            }
            
            c.handleMessage(message)
        }
    }
}

// 修正：超时监控
func (c *Client) timeoutMonitor() {
    defer c.wg.Done()
    
    ticker := time.NewTicker(30 * time.Second) // 30秒检查一次
    defer ticker.Stop()
    
    for {
        select {
        case <-c.exit:
            return
        case <-ticker.C:
            if time.Since(c.Login_time) > 60*time.Second {
                logs.SugarLogger.Error("客户端连接超时", "name", c.Name)
                c.safeClose()
                return
            }
        }
    }
}

// 修正：安全关闭方法
func (c *Client) safeClose() {
    c.exitOnce.Do(func() {
        close(c.exit)  // 只关闭一次
        
        // 关闭发送通道
        close(c.Send)
        
        // 关闭WebSocket连接
        if c.Conn != nil {
            c.Conn.Close()
        }
        
        // 通知管理器注销
        go func() {
            select {
            case Manager.Unregister <- c:
            case <-time.After(5 * time.Second):
                logs.SugarLogger.Error("注销客户端超时", "name", c.Name)
            }
        }()
    })
}

// 修正：发送消息
func (c *Client) SendMessage(msg []byte) error {
    select {
    case c.Send <- msg:
        c.Login_time = time.Now() // 更新活动时间
        return nil
    case <-c.exit:
        return fmt.Errorf("客户端已关闭")
    case <-time.After(5 * time.Second):
        return fmt.Errorf("发送消息超时")
    }
}

// 修正：关闭客户端
func (c *Client) Close() {
    c.safeClose()
    c.wg.Wait() // 等待所有goroutine退出
}

// 处理消息
func (c *Client) handleMessage(msg []byte) {
    defer func() {
        if r := recover(); r != nil {
            logs.SugarLogger.Error("处理消息panic", "error", r, "stack", debug.Stack())
        }
    }()
    
    var message model.Message
    if err := json.Unmarshal(msg, &message); err != nil {
        logs.SugarLogger.Error("消息解析失败", "error", err)
        return
    }
    
    c.Login_time = time.Now() // 更新活动时间
    
    switch message.Type {
	case 0: // 心跳
		c.SendMessage([]byte(`{"type":"pong"}`))
    case 1: // 广播消息
        Manager.Broadcast <- msg
    }
}

// 在ClientManager中添加获取用户的方法
func (m *ClientManager) GetUser(name string) *Client {
    m.UserLock.RLock()
    defer m.UserLock.RUnlock()
    return m.Users[name]
}