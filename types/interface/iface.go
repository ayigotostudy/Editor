package iface

type Action interface {
	Do(msg []byte) error
}