package model

type Message struct {
	Content    string `json:"content"`
	Type       uint   `json:"type" gorm:"comment:消息类型, 0.心跳， 1.文本"`
	To         string `json:"to" gorm:"comment:目标用户"`
	From       string `json:"from" gorm:"comment:发送用户"`
}

type Action struct {
	
}

func (Action) Do(msg []byte) error {
	
	return nil
}