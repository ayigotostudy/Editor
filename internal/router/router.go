package router

import (
	"tuyuan/internal/middlerware"
	"github.com/gin-gonic/gin"
)

func Init() *gin.Engine {
	r := gin.Default()
	r.Use(middleware.Cors())

	return r
}