package config

import (
	"os"

	"github.com/spf13/viper"
)

type Config struct {
	MySQL MySQL `yaml:"mysql"`
}

type MySQL struct {
	Host   string `yaml:"host"`
	Port   string `yaml:"port"`
	Pwd    string `yaml:"pwd"`
	DbName string `yaml:"dbname"`
	User   string `yaml:"user"`
}

var config Config

func Init() {
	workdir, _ := os.Getwd()
	viper.SetConfigName("config")
	viper.SetConfigType("yaml")
	viper.AddConfigPath(workdir + "/config")

	err := viper.ReadInConfig()
	if err != nil {
		panic(err)
	}

	if err = viper.Unmarshal(&config); err!= nil {
		panic(err)
	}
}

func GetMySQLConfig() MySQL {
	return config.MySQL
}