package router

import (
	"tuyuan/internal/controller"
	"tuyuan/internal/middlerware"
	"github.com/gin-gonic/gin"
)

func Init() *gin.Engine {
	r := gin.Default()
	r.Use(middleware.Cors())

	// WebSocket路由
	r.GET("/ws", controller.HandleWebSocket)

	// 静态文件服务（用于前端）
	r.Static("/web", "./web")
	r.StaticFile("/", "./web/index.html")

	return r
}