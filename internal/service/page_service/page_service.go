package page

import (
	"time"
	"tuyuan/types/model"

	"github.com/bytedance/sonic"
	"github.com/bytedance/sonic/ast"
)

type PageManager struct {
	Page map[int64]model.Page
}

var Manager = NewPageManager()

func NewPageManager() *PageManager {
	return &PageManager{
		Page: make(map[int64]model.Page),
	}
}

func (p *PageManager) Do(msg []byte) error {
	message := model.Message{}
	if err := sonic.Unmarshal(msg, &message); err != nil {
		return err
	}
	newRoot, err := sonic.GetFromString(message.Content)
	if err != nil {
		return err
	}
	pageId, err := newRoot.Get("id").Int64()
	if err != nil {
		return err
	}

	// 检查是否是新格式（包含shapes数组）
	newShapes := newRoot.Get("shapes")
	if newShapes.Valid() {
		// 新格式：图元数组
		return p.updateShapes(pageId, newRoot, message.Content)
	}

	// 兼容旧格式：pen对象
	return p.updatePen(pageId, newRoot, message.Content)
}

// 更新图元数组（新格式）
func (p *PageManager) updateShapes(pageId int64, newRoot ast.Node, newContent string) error {
	if _, ok := p.Page[pageId]; !ok {
		// 新页面，直接保存
		p.Page[pageId] = model.Page{
			Content: newContent,
		}
		return nil
	}

	// 获取旧页面的图元数组
	oldRoot, err := sonic.GetFromString(p.Page[pageId].Content)
	if err != nil {
		// 如果解析失败，直接使用新内容
		pa := p.Page[pageId]
		pa.Content = newContent
		p.Page[pageId] = pa
		return nil
	}

	oldShapes := oldRoot.Get("shapes")
	var oldShapesMap map[string]interface{}
	if oldShapes.Valid() {
		// 将旧图元数组转换为map，以id为key
		oldShapesArray, err := oldShapes.Array()
		if err == nil {
			oldShapesMap = make(map[string]interface{})
			for _, shape := range oldShapesArray {
				if shapeNode, ok := shape.(map[string]interface{}); ok {
					if id, ok := shapeNode["id"].(string); ok {
						oldShapesMap[id] = shapeNode
					}
				}
			}
		}
	} else {
		oldShapesMap = make(map[string]interface{})
	}

	// 获取新图元数组
	newShapesArray, err := newRoot.Get("shapes").Array()
	if err != nil {
		return err
	}

	// 由于前端是全量更新（每次发送所有图元），后端应该完全替换为新数组
	// 这样可以支持图元的更新、添加和删除操作
	// 注意：在多用户协作场景下，每个用户发送的都是自己视角下的完整图元列表
	// 后端会合并所有用户的图元（通过图元ID），所以删除操作需要特殊处理

	// 创建新图元map（用于快速查找和去重）
	newShapesMap := make(map[string]interface{})
	for _, shape := range newShapesArray {
		if shapeNode, ok := shape.(map[string]interface{}); ok {
			if id, ok := shapeNode["id"].(string); ok {
				newShapesMap[id] = shapeNode
			}
		}
	}

	// 合并策略：
	// 1. 新数组中的图元：使用新数据（更新或新增）
	// 2. 旧数组中的图元但不在新数组中：检查时间戳，如果旧图元更新则保留
	//    这样可以避免一个用户删除导致其他用户刚创建的图元被误删

	updatedShapesMap := make(map[string]interface{})

	// 先添加所有新图元
	for id, shape := range newShapesMap {
		updatedShapesMap[id] = shape
	}

	// 检查旧图元：如果不在新数组中，但时间戳较新，则保留
	// 这样可以保护其他用户刚创建的图元
	for oldId, oldShape := range oldShapesMap {
		if _, exists := newShapesMap[oldId]; !exists {
			// 旧图元不在新数组中，可能是被删除了
			// 但为了安全，我们检查时间戳：如果旧图元很新（最近5秒内），可能是其他用户刚创建的，保留它
			if oldShapeNode, ok := oldShape.(map[string]interface{}); ok {
				if timestamp, ok := oldShapeNode["timestamp"].(float64); ok {
					// 如果图元是最近5秒内创建的，保留它（可能是其他用户刚创建的）
					if time.Now().UnixMilli()-int64(timestamp) < 5000 {
						updatedShapesMap[oldId] = oldShape
					}
				}
			}
		}
	}

	// 将map转换回数组
	updatedShapes := make([]interface{}, 0, len(updatedShapesMap))
	for _, shape := range updatedShapesMap {
		updatedShapes = append(updatedShapes, shape)
	}

	// 构造更新后的页面内容
	pageContent := map[string]interface{}{
		"id":     pageId,
		"shapes": updatedShapes,
	}
	pageContentJSON, err := sonic.Marshal(pageContent)
	if err != nil {
		return err
	}

	pa := p.Page[pageId]
	pa.Content = string(pageContentJSON)
	p.Page[pageId] = pa

	return nil
}

// 更新pen对象（旧格式，兼容）
func (p *PageManager) updatePen(pageId int64, newRoot ast.Node, newContent string) error {
	if _, ok := p.Page[pageId]; !ok {
		// 新页面，直接保存
		p.Page[pageId] = model.Page{
			Content: newContent,
		}
		return nil
	}

	newPen := newRoot.Get("pen")
	if !newPen.Valid() {
		return nil
	}

	oldRoot, err := sonic.GetFromString(p.Page[pageId].Content)
	if err != nil {
		pa := p.Page[pageId]
		pa.Content = newContent
		p.Page[pageId] = pa
		return nil
	}
	oldPen := oldRoot.Get("pen")
	if !oldPen.Valid() {
		pa := p.Page[pageId]
		pa.Content = newContent
		p.Page[pageId] = pa
		return nil
	}

	newVersion, err := newPen.Get("version").Int64()
	if err != nil {
		return nil
	}
	oldVersion, err := oldPen.Get("version").Int64()
	if err != nil {
		pa := p.Page[pageId]
		pa.Content = newContent
		p.Page[pageId] = pa
		return nil
	}

	if newVersion > oldVersion {
		oldPenJSON, err := oldPen.MarshalJSON()
		if err != nil {
			return err
		}
		newPenJSON, err := newPen.MarshalJSON()
		if err != nil {
			return err
		}
		mergedPen, err := mergePensWithAST(oldPenJSON, newPenJSON)
		if err != nil {
			return err
		}

		var mergedPenObj interface{}
		if err := sonic.Unmarshal(mergedPen, &mergedPenObj); err != nil {
			return err
		}

		pageContent := map[string]interface{}{
			"id":  pageId,
			"pen": mergedPenObj,
		}
		pageContentJSON, err := sonic.Marshal(pageContent)
		if err != nil {
			return err
		}

		pa := p.Page[pageId]
		pa.Content = string(pageContentJSON)
		p.Page[pageId] = pa
	}

	return nil
}

// GetProcessedContent 获取处理后的页面内容，用于广播
func (p *PageManager) GetProcessedContent(msg []byte) ([]byte, error) {
	message := model.Message{}
	if err := sonic.Unmarshal(msg, &message); err != nil {
		return nil, err
	}

	newRoot, err := sonic.GetFromString(message.Content)
	if err != nil {
		return nil, err
	}

	pageId, err := newRoot.Get("id").Int64()
	if err != nil {
		return nil, err
	}

	// 获取处理后的页面内容
	page, ok := p.Page[pageId]
	if !ok {
		// 如果页面不存在（新页面），返回原始内容
		return msg, nil
	}

	// 检查是否是新格式（shapes数组）
	newShapes := newRoot.Get("shapes")
	if newShapes.Valid() {
		// 新格式：直接返回处理后的内容（包含所有图元）
		processedMessage := model.Message{
			Content: page.Content, // 这是处理后的完整页面内容（包含所有图元）
			Type:    message.Type,
			From:    message.From,
			To:      message.To,
		}
		processedMsg, err := sonic.Marshal(processedMessage)
		if err != nil {
			return msg, nil
		}
		return processedMsg, nil
	}

	// 兼容旧格式：pen对象
	newPen := newRoot.Get("pen")
	if !newPen.Valid() {
		return msg, nil
	}

	newVersion, err := newPen.Get("version").Int64()
	if err != nil {
		// 如果无法获取版本号，返回原始消息
		return msg, nil
	}

	// 获取旧页面的版本号
	oldRoot, err := sonic.GetFromString(page.Content)
	if err != nil {
		return msg, nil
	}
	oldPen := oldRoot.Get("pen")
	if !oldPen.Valid() {
		return msg, nil
	}

	oldVersion, err := oldPen.Get("version").Int64()
	if err != nil {
		return msg, nil
	}

	// 如果新版本号大于旧版本号，返回处理后的内容
	// 否则返回原始消息（可能是同一用户的不同绘制，需要实时显示）
	if newVersion > oldVersion {
		processedMessage := model.Message{
			Content: page.Content, // 这是处理后的完整页面内容（包含合并后的pen）
			Type:    message.Type,
			From:    message.From,
			To:      message.To,
		}
		processedMsg, err := sonic.Marshal(processedMessage)
		if err != nil {
			return msg, nil
		}
		return processedMsg, nil
	}

	// 版本号不更新时，返回原始消息（实时显示用户绘制）
	return msg, nil
}

func mergePensWithAST(oldPenJSON, newPenJSON []byte) ([]byte, error) {
	// 将旧画笔JSON解析为AST节点
	oldNode, err := sonic.GetFromString(string(oldPenJSON))
	if err != nil {
		return nil, err
	}

	// 将新画笔JSON解析为AST节点
	newNode, err := sonic.GetFromString(string(newPenJSON))
	if err != nil {
		return nil, err
	}

	// 定义需要覆盖的属性列表（points数组需要特殊处理）
	propertiesToOverride := []string{"color", "size", "pressure", "timestamp", "type", "id", "version"}

	// 遍历属性列表，用新值覆盖旧值
	for _, prop := range propertiesToOverride {
		newValNode := newNode.Get(prop)
		if newValNode.Valid() {
			oldNode.Set(prop, *newValNode)
		}
	}

	// points数组应该用新值替换（因为每次发送的是完整路径）
	pointsNode := newNode.Get("points")
	if pointsNode.Valid() {
		oldNode.Set("points", *pointsNode)
	}

	// 返回合并后的JSON
	return oldNode.MarshalJSON()
}
