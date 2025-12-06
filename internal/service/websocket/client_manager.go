package websocket

import (
	"log"
	"sync"
	"time"
	"tuyuan/logs"
	iface "tuyuan/types/interface"
)

type ClientManager struct {
	Clients     map[*Client]bool
	ClientsLock sync.RWMutex
	Users       map[string]*Client
	UserLock    sync.RWMutex
	Register    chan *Client
	Unregister  chan *Client
	Broadcast   chan []byte
	exit        chan struct{} // 使用空结构体，更节省内存
	Worker      iface.Action
}

var Manager = NewClientManager()

func NewClientManager() *ClientManager {
	return &ClientManager{
		Clients:    make(map[*Client]bool),
		Users:      make(map[string]*Client),
		Register:   make(chan *Client, 1000),
		Unregister: make(chan *Client, 1000),
		Broadcast:  make(chan []byte, 1000),
		exit:       make(chan struct{}),
	}
}

// 修正：正确添加客户端
func (m *ClientManager) AddClient(c *Client) {
	m.ClientsLock.Lock()
	defer m.ClientsLock.Unlock()
	m.Clients[c] = true
}

// 修正：正确移除客户端
func (m *ClientManager) RemoveClient(c *Client) {
	m.ClientsLock.Lock()
	defer m.ClientsLock.Unlock()
	delete(m.Clients, c) // 从map中删除，而不是标记为false
}

// 修正：添加用户
func (m *ClientManager) AddUser(c *Client) {
	m.UserLock.Lock()
	defer m.UserLock.Unlock()
	m.Users[c.Name] = c
}

// 修正：移除用户
func (m *ClientManager) RemoveUser(clientName string) {
	m.UserLock.Lock()
	defer m.UserLock.Unlock()
	delete(m.Users, clientName)
}

// 修正：安全的广播方法
func (m *ClientManager) BroadcastMessage(msg []byte) {
	m.ClientsLock.RLock()
	defer m.ClientsLock.RUnlock()

	var broadcastMsg []byte = msg

	if m.Worker != nil {
		// 处理消息（更新页面状态）
		err := m.Worker.Do(msg)
		if err != nil {
			logs.SugarLogger.Error("Worker处理消息失败", "error", err)
		} else {
			// 获取处理后的内容进行广播
			if pageManager, ok := m.Worker.(interface {
				GetProcessedContent([]byte) ([]byte, error)
			}); ok {
				processedMsg, err := pageManager.GetProcessedContent(msg)
				if err != nil {
					logs.SugarLogger.Error("获取处理后的内容失败", "error", err)
					// 如果获取失败，使用原始消息
					broadcastMsg = msg
				} else {
					broadcastMsg = processedMsg
				}
			}
		}
	} else {
		logs.SugarLogger.Error("Worker未设置")
	}

	// 广播处理后的消息
	for client := range m.Clients {
		select {
		case client.Send <- broadcastMsg:
			// 消息发送成功
		default:
			// 发送队列满，关闭连接
			logs.SugarLogger.Error("客户端 %s 发送队列满，准备关闭", client.Name)
			go m.safeUnregister(client)
		}
	}
}

// 安全注销客户端
func (m *ClientManager) safeUnregister(c *Client) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("安全注销时发生panic: %v", r)
		}
	}()

	select {
	case m.Unregister <- c:
	default:
		log.Printf("Unregister通道满，直接移除客户端")
		m.RemoveClient(c)
		m.RemoveUser(c.Name)
		c.Conn.Close()
	}
}

// 修正：心跳检测
func (m *ClientManager) SendHeartbeat(c *Client) {
	msg := []byte("pong")
	select {
	case c.Send <- msg:
		c.Login_time = time.Now()
	default:
		log.Printf("客户端 %s 心跳发送失败", c.Name)
		go m.safeUnregister(c)
	}
}

// 修正：主循环
func (m *ClientManager) Start() {
	log.Println("客户端管理器启动")

	for {
		select {
		case client := <-m.Register:
			m.handleRegister(client)
		case client := <-m.Unregister:
			m.handleUnregister(client)
		case msg := <-m.Broadcast:
			m.BroadcastMessage(msg)
		case <-m.exit:
			log.Println("客户端管理器停止")
			return
		}
	}
}

func (m *ClientManager) handleRegister(c *Client) {
	m.AddClient(c)
	m.AddUser(c)
	log.Printf("客户端注册: %s, 当前客户端数: %d", c.Name, len(m.Clients))
}

func (m *ClientManager) handleUnregister(c *Client) {
	m.RemoveClient(c)
	m.RemoveUser(c.Name)
	log.Printf("客户端注销: %s, 剩余客户端数: %d", c.Name, len(m.Clients))
}

func (m *ClientManager) SetWorker(worker iface.Action) {
	m.Worker = worker
}

// 修正：安全关闭
func (m *ClientManager) Close() {
	close(m.exit)

	// 安全关闭所有客户端
	m.ClientsLock.Lock()
	for client := range m.Clients {
		client.safeClose()
	}
	m.Clients = make(map[*Client]bool) // 清空map
	m.ClientsLock.Unlock()

	// 清空用户表
	m.UserLock.Lock()
	m.Users = make(map[string]*Client)
	m.UserLock.Unlock()

	// 关闭通道（在确保没有goroutine使用后）
	close(m.Register)
	close(m.Unregister)
	close(m.Broadcast)
}
