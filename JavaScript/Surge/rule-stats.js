// Surge 规则统计面板
// 显示当前配置的规则总数、各类型数量，以及每个远程规则集的条数。
// 规则集条数会缓存 6 小时，避免每次刷新面板都重新下载全部规则集。
// 参数（模块里可改）：title=标题 icon=图标 color=图标颜色 refresh=1 强制刷新缓存

const CACHE_KEY = 'anwen-rule-stats-cache'
const CACHE_TTL = 6 * 60 * 60 * 1000

function parseArgument() {
  const arg = {}
  const raw = typeof $argument === 'string' ? $argument : ''
  raw.split('&').forEach(function (pair) {
    const i = pair.indexOf('=')
    if (i > 0) arg[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1))
  })
  return arg
}

function httpAPI(path) {
  return new Promise(function (resolve, reject) {
    $httpAPI('GET', path, null, function (result) {
      if (result && (result.profile || result.enabled !== undefined)) resolve(result)
      else reject(new Error('httpAPI 无响应: ' + path))
    })
  })
}

function httpGet(url) {
  return new Promise(function (resolve) {
    $httpClient.get({ url: url, timeout: 15 }, function (error, response, data) {
      if (error || !data) resolve(null)
      else resolve(data)
    })
  })
}

// 从配置文本里取出 [Rule] 段落的每一行
function parseRuleLines(profile) {
  const lines = profile.split('\n')
  let inRule = false
  const rules = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (/^\[.*\]$/.test(line)) {
      inRule = /^\[Rule\]$/i.test(line)
      continue
    }
    if (!inRule || !line || line.startsWith('#') || line.startsWith('//')) continue
    rules.push(line)
  }
  return rules
}

function countLines(text) {
  return text.split('\n').filter(function (l) {
    const t = l.trim()
    return t && !t.startsWith('#') && !t.startsWith('//')
  }).length
}

function shortName(url) {
  try {
    const parts = url.split('?')[0].split('/')
    return decodeURIComponent(parts[parts.length - 1] || url)
  } catch (e) {
    return url
  }
}

async function main() {
  const arg = parseArgument()
  const title = arg.title || '规则统计'
  const icon = arg.icon || 'list.bullet.rectangle'
  const color = arg.color || '#6699FF'

  const res = await httpAPI('/v1/profiles/current?sensitive=0')
  const rules = parseRuleLines(res.profile || '')

  const typeCount = {}
  const ruleSets = []
  rules.forEach(function (line) {
    const parts = line.split(',')
    const type = (parts[0] || '').trim().toUpperCase()
    if (!type) return
    typeCount[type] = (typeCount[type] || 0) + 1
    if ((type === 'RULE-SET' || type === 'DOMAIN-SET') && parts[1]) {
      const url = parts[1].trim()
      if (/^https?:\/\//.test(url)) ruleSets.push(url)
    }
  })

  // 规则集条数：优先用缓存
  let cache = {}
  try { cache = JSON.parse($persistentStore.read(CACHE_KEY) || '{}') } catch (e) { cache = {} }
  const now = Date.now()
  const force = arg.refresh === '1'

  const setResults = await Promise.all(ruleSets.map(async function (url) {
    const hit = cache[url]
    if (!force && hit && now - hit.t < CACHE_TTL) {
      return { name: shortName(url), count: hit.n }
    }
    const text = await httpGet(url)
    if (text === null) {
      return { name: shortName(url), count: hit ? hit.n : -1 }
    }
    const n = countLines(text)
    cache[url] = { n: n, t: now }
    return { name: shortName(url), count: n }
  }))
  try { $persistentStore.write(JSON.stringify(cache), CACHE_KEY) } catch (e) {}

  const setTotal = setResults.reduce(function (s, r) { return s + Math.max(r.count, 0) }, 0)
  const localTotal = rules.length - ruleSets.length
  const grandTotal = localTotal + setTotal

  const typeLine = Object.keys(typeCount)
    .sort(function (a, b) { return typeCount[b] - typeCount[a] })
    .map(function (t) { return t + ' ' + typeCount[t] })
    .join(' · ')

  const setLines = setResults
    .slice()
    .sort(function (a, b) { return b.count - a.count })
    .map(function (r) { return r.name + '：' + (r.count < 0 ? '读取失败' : r.count) })

  const content = [
    '规则总计：' + grandTotal + '（本地 ' + localTotal + ' + 规则集 ' + setTotal + '）',
    typeLine,
  ].concat(setLines).join('\n')

  $done({ title: title, content: content, icon: icon, 'icon-color': color })
}

main().catch(function (e) {
  $done({
    title: '规则统计',
    content: '读取失败：' + (e && e.message ? e.message : e),
    icon: 'exclamationmark.triangle',
    'icon-color': '#CB1B45',
  })
})
