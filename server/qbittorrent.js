import http from './http.js';
import parseTorrent from 'parse-torrent'
import { srvRouter } from './server.js';

let QB_SID = '';
const qbUrl = process.env.QB_URL || '';
const endpoint = qbUrl ? (qbUrl.endsWith('/') ? qbUrl : qbUrl + '/') : '';
const login = async () => {
  if (!endpoint) return;
  try {
    const data = new URLSearchParams();
    data.append('username', process.env.QB_USER);
    data.append('password', process.env.QB_PASS);
    const resp = await http.post(`${endpoint}api/v2/auth/login`, data, {
      headers: {
        'Referer': `${process.env.QB_URL}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });
    const cookie = resp.headers['set-cookie']?.[0];
    if (cookie) {
      QB_SID = cookie.split(';')[0];
      QB_SID = QB_SID.slice(QB_SID.indexOf('=') + 1);
    }
  } catch (e) {
    console.error(e);
  }
}

const renameTorrent = async (hash, name) => {
  if (!endpoint) return null;
  const data = new URLSearchParams();
  data.append('hash', hash);
  data.append('name', name);
  try {
    const resp = await http.post(`${endpoint}api/v2/torrents/rename`, data, {
      headers: {
        Cookie: `SID=${QB_SID}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    });
    if (resp.status === 200) {
      console.log(`Renamed to ${name}`);
    }
    return resp.status;
  } catch (e) {
    const status = e.response?.status;
    if (status === 403) {
      await login();
    }
    switch (status) {
      case 400:
        console.error('Bad request');
        break;
      case 403:
        console.error('Forbidden, re-logging in...');
        break;
      case 404:
        console.error(`${name} not found`);
        break;
      default:
        console.error(e);
        break;
    }
    return status;
  }
}

const getTorrent = async (req, res) => {
  const torrentUrl = req.query.url;
  const newName = req.query.name;
  console.log(`Downloading ${newName} from ${torrentUrl}`);

  // get torrent file to obtain infoHash
  let infoHash = null;
  try {
    const response = await http.get(torrentUrl, { responseType: 'arraybuffer' });
    const torrent = await parseTorrent(Buffer.from(response.data, 'binary'));
    infoHash = torrent.infoHash;
  } catch (e) {
    console.error(e);
  }

  if (!infoHash) {
    res.status(502).send('Failed to fetch torrent');
    return;
  }

  // 302 redirect
  res.status(302).redirect(torrentUrl);

  //detect qbittorrent is ready
  if (!QB_SID) {
    await login();
  }
  if (!QB_SID) {
    console.error('Failed to login to qBittorrent');
    return;
  }

  // rename torrent
  let retries = 5;
  while (retries-- > 0) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const status = await renameTorrent(infoHash, newName);
    if (status === 200) break;
  }
}

srvRouter.get('/torrent', getTorrent);
await login();
