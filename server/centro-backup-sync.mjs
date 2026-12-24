const encode = new TextEncoder();
const PREFIX = 'system-backups/v1/';
const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
async function sha(bytes) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}
function base64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(out);
}
// Execute uma chamada por vez a partir de runBackup. O marcador só é gravado após o ACK do Centro.
export async function syncCentroBackup(env, row) {
  if (!env.CENTRO_BACKUP_URL || !env.CENTRO_BACKUP_TOKEN)
    return { complete: false, error: 'Envio ao Centro ainda não configurado.' };
  let origin;
  try {
    const url = new URL(env.CENTRO_BACKUP_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw new Error();
    origin = url.origin;
  } catch { return { complete: false, error: 'Endereço do Centro inválido.' }; }
  try {
    const object = await env.BUCKET.get(PREFIX + row.id + '/manifest.json');
    if (!object) throw new Error('Manifesto local indisponível.');
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (await sha(bytes) !== row.manifest_hash) throw new Error('Manifesto local inválido.');
    const manifest = JSON.parse(new TextDecoder().decode(bytes));
    const total = manifest.summary.volumes, per = manifest.summary.partsPerVolume ?? 200;
    const prefix = PREFIX + row.id + '/centro-sync/' + row.manifest_hash + '/';
    const sent = new Set();
    let cursor;
    do {
      const page = await env.BUCKET.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
      for (const item of page.objects || []) sent.add(Number(item.key.slice(prefix.length)));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    let volume = 1;
    while (volume <= total && sent.has(volume)) volume++;
    if (volume > total) return { complete: true, received: total, total };
    const parts = manifest.parts.slice((volume - 1) * per, volume * per);
    if (parts.some(p => p.size > 12 * 1024 * 1024))
      throw new Error('Uma parte local excede o limite de envio de 12 MiB.');
    let index = -1;
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          if (index === -1) {
            controller.enqueue(encode.encode(JSON.stringify({ type: 'manifest', volume, volumes: total, data: manifest }) + '\n'));
            index = 0;
          } else if (index < parts.length) {
            const part = parts[index++], stored = await env.BUCKET.get(part.part_key);
            if (!stored) throw new Error('Parte local indisponível.');
            const content = new Uint8Array(await stored.arrayBuffer());
            if (content.length !== part.size || await sha(content) !== part.sha256) throw new Error('Parte local inválida.');
            controller.enqueue(encode.encode(JSON.stringify({ type: 'part', key: part.part_key, data: base64(content) }) + '\n'));
          } else controller.close();
        } catch (error) { controller.error(error); }
      }
    });
    const response = await fetch(origin + '/api/backup-import/' + row.id + '/volumes/' + volume, {
      method: 'PUT', redirect: 'error', body: stream,
      headers: { 'Content-Type': 'application/x-ndjson', Authorization: 'Bearer ' + env.CENTRO_BACKUP_TOKEN }
    });
    if (!response.ok) throw new Error('Centro respondeu HTTP ' + response.status + '.');
    const ack = await response.json();
    if (ack.backupId !== row.id || ack.volume !== volume || ack.verified !== true)
      throw new Error('Confirmação do Centro inválida.');
    await env.BUCKET.put(prefix + volume, JSON.stringify({ volume, verifiedAt: new Date().toISOString() }));
    sent.add(volume);
    return { complete: sent.size >= total, received: sent.size, total };
  } catch (error) {
    return { complete: false, error: error instanceof Error ? error.message : 'Falha no envio ao Centro.' };
  }
}
