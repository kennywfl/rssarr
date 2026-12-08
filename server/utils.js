export const parseParamsFinal = (url) => {
  // 1. 提取路径和查询部分
  const pathMatch = url.match(/\/Torznab\/(.*?)\/api\?/);
  if (!pathMatch) return null;
  const rss_url = pathMatch[1] ? pathMatch[1] : '';

  // 2. 分离查询字符串
  const queryStartIndex = url.indexOf('api?');
  const queryString = url.slice(queryStartIndex + 4);

  // 3. 解析参数
  const params = new URLSearchParams(queryString);

  return {
    rss_url: rss_url,
    params: {
      t: params.get('t'),
      q: params.get('q'),
      cat: params.get('cat'),
      imdbid: params.get('imdbid'),
      season: params.get('season'),
      ep: params.get('ep'),
      limit: params.get('limit'),
      offset: params.get('offset')
    }
  };
}

export const getTorrentProxy = (req) => {
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  const proxyhost = req.headers['x-forwarded-host'] || req.get('Host');
  let torrentProxy = proto + "://" + proxyhost + process.env.BASE_URL;
  if (torrentProxy.endsWith('/')) torrentProxy += 'torrent';
  else torrentProxy += '/torrent';
  return torrentProxy;
};

/**
* 模糊匹配函数
* @param {string} query - 搜索关键词（如 "Welcome to Japan Ms Elf"）
* @param {string} title - 待匹配的标题（如 "[ANi] Welcome to Japan, Ms. Elf! - S03E01"）
* @returns {boolean} 是否匹配
*/
export const fuzzyMatch = (query, title) => {
  // 1. 标准化处理：转为小写并移除标点符号
  const normalize = (str) =>
    str.toLowerCase()
      .replace(/[^\w\s]/g, ' ')  // 移除非单词、非空格字符
      .split(/\s+/)              // 按空格分割为单词数组
      .filter(word => word);     // 移除空字符串

  // 2. 获取处理后的查询词和标题词
  const queryWords = normalize(query);
  const titleWords = normalize(title);

  // 3. 拼起查询词
  const queryStr = queryWords.join('');
  const titleStr = titleWords.join('');

  // 3. 检查标题是否包含查询词
  return titleStr.includes(queryStr)
}

const BRACKET_VERSION_RE = /\s*[\[【]\s*(v(?:[2-9]|\d{2,}))\s*[\]】]\s*/gi;
const EPISODE_VERSION_RE = /(?<=\d)\s*(v(?:[2-9]|\d{2,}))(?=\b|[\[【\s._-])/gi;

const normalizeVersion = (raw) => {
  if (!raw) return '';
  const trimmed = raw.trim().toUpperCase();
  return /^\d+$/.test(trimmed) ? `V${trimmed}` : trimmed;
};

export const stripVersionTags = (title) =>
  title
    .replace(BRACKET_VERSION_RE, (full, _ver, offset) => {
      if (offset === 0) return full;
      const hasLeadingSpace = /^\s/.test(full);
      const hasTrailingSpace = /\s$/.test(full);
      return hasLeadingSpace && hasTrailingSpace ? ' ' : '';
    })
    .replace(EPISODE_VERSION_RE, '');

const matchRuleTitle = (title, pattern) => {
  const directMatch = title.match(pattern);
  if (directMatch?.groups?.episode) {
    return directMatch;
  }
  const stripped = stripVersionTags(title);
  if (stripped !== title) {
    const fallbackMatch = stripped.match(pattern);
    if (fallbackMatch?.groups?.episode) {
      return fallbackMatch;
    }
  }
  return directMatch;
};

const extractVersion = (title, match) => {
  if (match?.groups?.version) {
    return normalizeVersion(match.groups.version);
  }
  for (const m of title.matchAll(BRACKET_VERSION_RE)) {
    if (m.index > 0) {
      return normalizeVersion(m[1]);
    }
  }
  const epMatch = title.match(EPISODE_VERSION_RE);
  if (epMatch) {
    return normalizeVersion(epMatch[0]);
  }
  return '';
};

export const processItems = async (items, rules, req, isMikan) => {
  const torrentProxy = getTorrentProxy(req);
  const releaseGroup = /^[\[【](?<subgroup>[^\]】]+?)[\]】].*$/;
  const trackers = new URLSearchParams();
  trackers.append("tr", "http://t.acg.rip:6699/announce");
  trackers.append("tr", "http://nyaa.tracker.wf:7777/announce");
  trackers.append("tr", "https://tr.bangumi.moe:9696/announce");
  trackers.append("tr", "https://tr.bangumi.moe:6969/announce");
  trackers.append("tr", "http://open.acgnxtracker.com/announce");
  trackers.append("tr", "https://open.acgnxtracker.com/announce");

  const processedItems = [];
  for (const item of items) {
    const title = item.title[0];
    const link = item.link;
    const enclosure = item?.enclosure || [{ $: { url: link[0], type: 'application/x-bittorrent', length: 0 } }];
    const pubDate = item?.pubDate || item?.torrent?.[0]?.pubDate || [new Date().toISOString()];
    const isMagnet = enclosure[0].$.url.startsWith("magnet:");

    for (const { pattern, series, season, language, quality, offset } of rules) {
      const match = matchRuleTitle(title, pattern);
      if (!match?.groups?.episode) continue;
      const { episode } = match.groups;
      const episodeWithOffset = Number.parseInt(episode) + (Number.parseInt(offset) || 0);
      const epWithPadding = episodeWithOffset.toString().padStart(2, "0");

      let group = '';
      if (match?.groups?.subgroup) {
        group = `[${match.groups.subgroup}] `;
      } else {
        const res = title.match(releaseGroup);
        if (res?.groups?.subgroup) {
          group = `[${res.groups.subgroup}] `;
        }
      }

      const version = extractVersion(title, match);
      const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const hasVersionInQuality = version && new RegExp(`\\b${escapedVersion}\\b`, 'i').test(quality);
      const qualityWithVersion = version && !hasVersionInQuality ? `${quality} ${version}` : quality;

      const normalized = `${group}${series} - S${season}E${epWithPadding} - ${language} - ${qualityWithVersion}`;
      let newUrl;

      if (isMagnet) {
        const trackersStr = trackers.toString();
        const dn = encodeURIComponent(normalized);
        const cleanMagnet = enclosure[0].$.url.split('&')[0];
        newUrl = `${cleanMagnet}&dn=${dn}&${trackersStr}`;
      } else {
        const params = new URLSearchParams();
        params.append("url", enclosure[0].$.url);
        params.append("name", normalized);
        newUrl = `${torrentProxy}?${params.toString()}`;
      }

      if (isMikan) {
        pubDate[0] = pubDate[0] + "+08:00";
      }

      processedItems.push({
        title: [normalized],
        pubDate,
        enclosure: [{
          $: {
            url: newUrl,
            type: enclosure[0].$.type,
            length: enclosure[0].$.length || 0
          }
        }],
        link,
        guid: [{
          $: { isPermaLink: true },
          _: link[0]
        }]
      });
      break;
    }
  }

  if (processedItems.length === 0) {
    processedItems.push(createPlaceholderItem());
  }

  return processedItems;
};

const createPlaceholderItem = () => ({
  title: ["Placeholder"],
  pubDate: [new Date().toISOString()],
  enclosure: [{
    $: {
      url: "https://placeholder.com",
      type: "application/x-bittorrent",
      length: 0
    }
  }],
  link: ["https://placeholder.com"],
  guid: [{
    $: { isPermaLink: true },
    _: "https://placeholder.com"
  }]
});
