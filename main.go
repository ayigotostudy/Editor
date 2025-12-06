package main

import (
	"context"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	"tuyuan/component"
	"tuyuan/config"
	"tuyuan/internal/router"
	"tuyuan/internal/service/websocket"
	"tuyuan/logs"
)

func main() {
	config.Init()
	logs.Init()
	component.Init()

	r := router.Init()

	// 启动WebSocket管理器
	go websocket.Manager.Start()
	logs.SugarLogger.Info("WebSocket管理器已启动")

	// 创建HTTP服务器
	srv := &http.Server{
		Addr:    ":9090",
		Handler: r,
	}

	// 在goroutine中启动服务器
	go func() {
		logs.SugarLogger.Info("HTTP服务器启动在 :9090")
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logs.SugarLogger.Fatalf("服务器启动失败: %v", err)
		}
	}()

	// 等待中断信号以进行优雅关闭
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, os.Interrupt, syscall.SIGTERM, syscall.SIGINT)
	
	// 阻塞直到收到信号
	sig := <-quit
	logs.SugarLogger.Infof("收到信号: %v，开始优雅关闭", sig)

	// 给服务器30秒时间完成现有请求
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	
	if err := srv.Shutdown(ctx); err != nil {
		logs.SugarLogger.Errorf("服务器强制关闭: %v", err)
	}

	// 关闭WebSocket管理器
	websocket.Manager.Close()
	
	logs.SugarLogger.Info("服务已关闭")
}