package model

import "gorm.io/gorm"

type Page struct {
	gorm.Model
	Content string `json:"content"`
}

func (Page) TableName() string {
	return "page"
}
