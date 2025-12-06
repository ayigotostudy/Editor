package controller

import (
	"net/http"
	"tuyuan/internal/service/websocket"
	"tuyuan/logs"

	page_service "tuyuan/internal/service/page_service"

	"github.com/gin-gonic/gin"
	web "github.com/gorilla/websocket"
)

func Up(c *gin.Context) *web.Conn {
	conn, err := (&web.Upgrader{CheckOrigin: func(r *http.Request) bool {
		logs.SugarLogger.Info("升级协议", "ua:", r.Header["User-Agent"], "referer:", r.Header["Referer"])

		return true
	}}).Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		http.NotFound(c.Writer, c.Request)

		return nil
	}
	websocket.Manager.SetWorker(page_service.Manager)
	return conn
}

// HandleWebSocket 处理WebSocket连接
func HandleWebSocket(c *gin.Context) {
	conn := Up(c)
	if conn == nil {
		return
	}

	// 获取用户名（从查询参数）
	name := c.Query("name")
	if name == "" {
		name = "匿名用户"
	}

	// 获取客户端地址
	addr := c.ClientIP()

	// 创建客户端并注册
	client := websocket.NewClient(name, addr, conn)
	websocket.Manager.Register <- client

	logs.SugarLogger.Infof("新客户端连接: %s, 地址: %s", name, addr)
}

func SendMessage(conn *web.Conn, message string) {
	err := conn.WriteMessage(web.TextMessage, []byte(message))
	if err != nil {
		logs.SugarLogger.Error("发送消息失败", "error:", err)
	}
}
