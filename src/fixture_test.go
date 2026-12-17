package main

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// 只有测试二进制含样例。正式服务永远不会回退到样例页面。
type fixture struct{ count atomic.Int32 }

func (f *fixture) generate(ctx context.Context, c modelCall) (answer, int, error) {
	f.count.Add(1)
	var payload struct {
		Messages []struct {
			Content string `json:"content"`
		} `json:"messages"`
	}
	if json.Unmarshal(c.Body, &payload) != nil {
		return answer{}, -1, invalid
	}
	text := payload.Messages[len(payload.Messages)-1].Content
	a := &artifact{Title: "周末球局", Summary: "可以按周六或周日筛选活动，打开场次详情后再返回。", HTML: club, CSS: theme, JS: clubJS}
	switch {
	case text == "帮我做一个网站":
		return answer{Kind: "clarify", Question: "这个网站要帮助访客完成什么？"}, 600, nil
	case strings.Contains(text, "真实支付"):
		return answer{Kind: "scope", Limitation: "这里不能发起真实支付", Proposal: "展示不扣款的本地页面"}, 600, nil
	case text == "timeout":
		return answer{}, -1, fault("MODEL_TIMEOUT")
	case text == "invisible":
		a.HTML = "<main><button>不可见</button></main>"
		a.CSS = "main {opacity:0}"
		a.JS = ""
	case text == "broken":
		a.JS = "missingFunction()"
	case text == "policy":
		a.JS = "fetch('https://example.invalid')"
	case len(payload.Messages) > 3 && strings.Contains(payload.Messages[0].Content, editInstruction):
		var base editBase
		if json.Unmarshal([]byte(payload.Messages[1].Content), &base) != nil {
			return answer{}, -1, invalid
		}
		a.HTML, a.CSS, a.JS, a.Title = base.HTML, base.CSS, base.JS, base.Title
		a.Summary = "已基于当前版生成候选，请试用后决定是否采用。"
		if strings.Contains(text, "周三") && !strings.Contains(a.JS, "周三晚上") {
			a.HTML = strings.Replace(a.HTML, "<button>周日</button>", "<button>周日</button><button>周三</button>", 1)
			a.JS = strings.Replace(a.JS, "]];let day", "],['周三晚上','周三晚场','下班后来一起打球。']];let day", 1)
		}
		if strings.Contains(text, "白色") || strings.Contains(text, "白底") {
			a.CSS += "body{background:#fff}"
		}
		if strings.Contains(text, "蓝色") {
			a.CSS += "body{background:#d8ebff}"
		}
		if strings.Contains(text, "晚间数独") {
			a.HTML = strings.Replace(a.HTML, base.Title, "晚间数独", 1)
			a.Title = "晚间数独"
		} else if strings.Contains(text, "标题") {
			a.HTML = strings.Replace(a.HTML, base.Title, "球友俱乐部", 1)
			a.Title = "球友俱乐部"
		}
	case strings.Contains(text, "数独"):
		a.Title, a.Summary = "简单数独", "点击空白格，填入 1 到 4。"
		a.HTML = "<main><h1>简单数独</h1><div></div></main>"
		a.CSS = "div{display:grid;grid-template-columns:repeat(4,48px)}input{height:44px;text-align:center}"
		a.JS = "for(const d of '1034041221404321'){const n=document.createElement('input');n.maxLength=1;if(d!=='0'){n.value=d;n.readOnly=true}document.querySelector('div').append(n)}"
	case strings.Contains(text, "看板"):
		a.Title = "任务看板"
		a.Summary = "可以新增任务、移动状态和隐藏已完成事项。"
		a.HTML = `<main><small>MY WORKSPACE</small><h1>任务看板</h1><input placeholder="任务名称"><button id="add">添加任务</button><button id="hide">只看未完成</button><article></article></main>`
		a.CSS = theme
		a.JS = `const rows=[];let filter=false;const input=document.querySelector('input'),list=document.querySelector('article');function draw(){list.replaceChildren();for(const x of rows){if(filter&&x.s===2)continue;const b=document.createElement('button');b.textContent=x.name+' · '+['待办','进行中','已完成'][x.s];b.onclick=()=>{x.s=(x.s+1)%3;draw()};list.append(b)}};document.querySelector('#add').onclick=()=>{rows.push({name:input.value,s:0});input.value='';draw()};document.querySelector('#hide').onclick=()=>{filter=!filter;draw()}`
	case strings.Contains(text, "阅读"):
		a.Title = "阅读计划"
		a.Summary = "输入书本页数与每日阅读量，计算所需天数。"
		a.HTML = `<main><h1>阅读计划</h1><input type="number" placeholder="总页数"><input type="number" placeholder="每日页数"><button>计算天数</button><output></output></main>`
		a.JS = `const [total,rate]=document.querySelectorAll('input');document.querySelector('button').onclick=()=>document.querySelector('output').textContent=rate.value>0?Math.ceil(total.value/rate.value)+' 天':'请输入有效页数'`
	case strings.Contains(text, "作品集"):
		a.Title = "碎片档案"
		a.Summary = "按类型浏览作品。"
		a.HTML = `<main><h1>碎片档案</h1><button>自然</button><button>建筑</button><article>森林 · 白塔</article></main>`
		a.JS = `document.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>document.querySelector('article').textContent=['森林','白塔'][i])`
	}
	out := answer{Kind: "artifact", Artifact: a}
	if !validate(&out, c.Key) {
		return answer{}, 500, invalid
	}
	return out, 500, nil
}

const theme = `body{min-height:100vh;background:radial-gradient(circle at 92% 14%,#d7e78b,transparent 33%),#f8f6e9;color:#113f30}main{padding:8%;max-width:1050px;margin:auto}h1{font-size:clamp(38px,6vw,80px);letter-spacing:-.06em;margin:24px 0 12px}small{letter-spacing:4px;font-weight:bold}p{margin:12px 0 40px;line-height:1.8}button,input{padding:12px 22px;border-radius:30px;border:1px solid #1d5037;background:transparent;color:inherit;cursor:pointer;font:inherit;margin:4px}button:hover,button.on{background:#123f30;color:white}section,article{padding:26px 0;display:flex;gap:14px;flex-wrap:wrap}section button{flex:1 0 195px;padding:26px;border-radius:22px;border:0;text-align:left;background:#154938;color:#fcffdd}section button+button{background:#d8eb9c;color:#144232}h2{font-size:27px}article{font-size:18px}output{display:block;font-size:38px;padding:20px}`
const club = `<main><small>WEEKEND  /  BADMINTON</small><h1>周末球局</h1><p>给周末留一块球场。在这里认识新搭档，一起练习，一起打球。</p><div><button class="on">全部</button><button>周六</button><button>周日</button></div><section></section><article hidden></article></main>`
const clubJS = `const games=[['周六上午','双打训练','和搭档练习发接球与轮转。'],['周日下午','自由组局','自由配对，轮流上场。']];let day=0;const list=document.querySelector('section'),detail=document.querySelector('article');function draw(){list.replaceChildren();detail.replaceChildren();games.forEach(([date,name,desc],i)=>{if(day&&day!==i+1)return;const b=document.createElement('button'),h=document.createElement('h2');h.textContent=name;b.append(date,h,'查看详情 ↗');b.onclick=()=>{list.replaceChildren();const back=document.createElement('button');back.textContent='返回';back.onclick=draw;detail.append(name+' · '+desc,back)};list.append(b)})};const tabs=document.querySelectorAll('div button');tabs.forEach((b,i)=>b.onclick=()=>{day=i;tabs.forEach(x=>x.classList.toggle('on',x===b));draw()});draw()`

func TestLocalStudio(t *testing.T) {
	if os.Getenv("DAMS_FIXTURE") != "local-only" {
		t.Skip("local integration only")
	}
	l, e := openLedger(filepath.Join(t.TempDir(), "local.db"), time.Now)
	if e != nil {
		t.Fatal(e)
	}
	defer l.db.Close()
	q, _ := qwen("llm-localtest")
	web, api, keys, dist := "127.0.0.1:4173", "127.0.0.1:8080", "127.0.0.1:8081", "web/dist"
	if os.Getenv("DAMS_BROWSER_TEST") == "1" {
		web, api, keys = "127.0.0.1:14173", "127.0.0.1:18080", "127.0.0.1:18081"
		dist = filepath.Join(os.Getenv("DAMS_EVIDENCE"), "dist")
	}
	cfg := config{Origin: "http://" + web, KeyOrigin: "http://" + keys, Secret: random(32), Release: "local-test", PlatformKey: random(32), Models: []model{deepseek(), q}, Demo: true}
	s := newServer(cfg, l, &fixture{})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-time.After(15 * time.Second):
				s.sweep()
			}
		}
	}()

	errs := make(chan error, 3)
	for addr, handler := range map[string]http.Handler{api: s.api(), keys: s.keys(), web: http.FileServer(http.Dir(dist))} {
		ln, err := net.Listen("tcp", addr)
		if err != nil {
			t.Fatal(err)
		}
		defer ln.Close()
		go func() { errs <- http.Serve(ln, handler) }()
	}
	t.Log("LOCAL_FIXTURE_READY")
	t.Fatal(<-errs)
}
