package component

import (
	"tuyuan/config"
	"fmt"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

// 注册mysql
func initMySQL() {
	conf := config.GetMySQLConfig()
	dsn := fmt.Sprintf("%s:%s@tcp(%s:%s)/%s?charset=utf8mb4&parseTime=True&loc=Local", conf.User, conf.Pwd, conf.Host, conf.Port, conf.DbName)
	var err error
	db, err = gorm.Open(mysql.Open(dsn), &gorm.Config{
		DisableForeignKeyConstraintWhenMigrating: true,
	})
	if err != nil {
		panic(err)
	}

	initModel()
}

func GetMySQLDB() *gorm.DB {
	return db
}


func initModel() {
}