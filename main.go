package main

import (
	"tuyuan/component"
	"tuyuan/config"
	"tuyuan/internal/router"
	"tuyuan/logs"
)

func main() {
	config.Init()
	logs.Init()
	component.Init()

	r := router.Init()
	r.Run(":9090")
}