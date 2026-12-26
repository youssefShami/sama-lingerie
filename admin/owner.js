(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Beirut', dateStyle: 'medium', timeStyle: 'short' });
  const when = value => value ? date.format(new Date(value)) : '—';
  const apiPath = '/api/owner';
  const list = $('#ownerBackupList'), detail = $('#ownerBackupDetail'), photos = $('#ownerPhotoList');
  const status = $('#ownerStatus'), now = $('#ownerBackupNow'), restore = $('#ownerRestoreForm');
  const historyLabels = { queued: 'Queued', running: 'In progress', ready: 'Ready', failed: 'Failed', interrupted: 'Interrupted' };
  let app, timer, session = 0, request = 0, selection = 0, selected = null;

  function setup(adapter) { app = adapter; }
  function clear() {
    session++;
    clearTimeout(timer);
    selected = null;
    list.replaceChildren(new Option('Select a backup', ''));
    detail.hidden = true;
    status.textContent = '';
    $('#ownerTrash').replaceChildren();
    $('#ownerHealth').replaceChildren();
    $('#ownerActivity').replaceChildren();
    restore.reset();
    now.disabled = false;
  }

  function el(tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  }
  async function read(path = '', body) {
    const response = await app.api(apiPath + path, body ? {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
    } : {});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not complete the Superadmin operation.');
    return data;
  }
  function message(error) { if (error.message !== 'unauthorized') app.toast(error.message, 'bad'); }

  async function refresh(preferred) {
    clearTimeout(timer);
    const turn = ++request, active = session;
    try {
      const data = await read();
      if (active !== session || turn !== request) return;
      const choice = preferred || list.value;
      list.replaceChildren(new Option('Select a backup', ''), ...data.history.map(job => {
        const label = when(job.startedAt) + ' · ' + job.by + ' · ' + historyLabels[job.status];
        const option = new Option(label, job.id);
        option.disabled = job.status !== 'ready';
        return option;
      }));
      list.value = data.history.some(job => job.id === choice && job.status === 'ready') ? choice : '';
      if (!list.value) detail.hidden = true;
      const latest = data.history[0];
      const pending = data.history.some(job => job.status === 'queued' || job.status === 'running');
      now.disabled = pending;
      status.textContent = !latest ? 'No backups yet.' : 'Latest backup · ' + historyLabels[latest.status] +
        ' · ' + when(latest.startedAt) + (latest.error ? '. ' + latest.error : '');
      if (pending) timer = setTimeout(refresh, 6000);
      if (!data.diagnostics.lastBackupAt || Date.now()-Date.parse(data.diagnostics.lastBackupAt)>36*3600000) status.textContent += ' · No recent successful backup; check the schedule.';

      const trash = data.trash.map(item => {
        const row = el('li', '');
        row.append(el('span', item.name + ' · deleted by ' + item.deletedBy + ' · recover until ' + when(item.expiresAt)));
        const button = el('button', 'Restore');
        button.type = 'button';
        button.className = 'btn btn--soft btn--xs';
        button.addEventListener('click', () => restoreProduct(item.id, button));
        row.append(button);
        return row;
      });
      $('#ownerTrash').replaceChildren(...(trash.length ? trash : [el('li', 'No deleted products in the last 48 hours.')]));
      const d = data.diagnostics;
      const metrics = [
        ['Data storage', d.backend === 'supabase' ? 'Supabase' : 'Netlify Blobs'],
        ['Published catalogue', d.cataloguePublished ? when(d.catalogueUpdatedAt) : 'No published catalogue'],
        ['Catalogue products', d.products], ['Tracked stock records', d.trackedStock], ['Active staff accounts', data.activeAccounts],
        ['Last completed backup', when(d.lastBackupAt)], ['Deployment', d.deployment || 'Unavailable']
      ];
      $('#ownerHealth').replaceChildren(...metrics.flatMap(([key, value]) => [el('dt', key), el('dd', value)]));
      $('#ownerActivity').replaceChildren(...(data.accountActivity.length ? data.accountActivity.map(event =>
        el('li', when(event.at) + ' · ' + event.actor + ' · ' + event.action + ' · ' + event.target)
      ) : [el('li', 'No recorded changes yet.')]));
    } catch (error) {
      if (active === session && turn === request) {
        now.disabled = false;
        status.textContent = 'Could not load backup history. Use Refresh to try again.';
        message(error);
      }
    }
  }

  function backupPath(id) { return '?backup=' + encodeURIComponent(id); }
  function photoLink() {
    $('#ownerPhotoDownload').href = apiPath + backupPath(list.value) + '&photo=' + encodeURIComponent(photos.value);
  }
  async function selectBackup() {
    const version = ++selection, active = session;
    const id = list.value, path = backupPath(id);
    selected = null;
    detail.hidden = true;
    restore.reset(); $('#ownerBackupVerification').textContent = ''; $('#ownerBackupVerify').disabled = false;
    if (!id) return;
    try {
      const data = await read(path);
      if (active !== session || version !== selection || list.value !== id) return;
      selected = { id, version: data.version, photos: data.photos };
      $('#ownerRestorePreview').textContent = `Preview: ${data.preview.added} added, ${data.preview.removed} removed, ${data.preview.changed} changed products.`;
      $('#ownerBackupInfo').textContent = when(data.capturedAt) + ' · ' + data.products + ' products · ' + data.photos.length + ' photos · ' + data.counts.orders + ' orders · ' + data.counts.sales + ' POS sales · ' + data.counts.staff + ' staff accounts';
      $('#ownerBackupDownload').href = apiPath + path + '&download=1';
      photos.replaceChildren(...data.photos.map(key => new Option(key, key)));
      $('#ownerPhotoRow').hidden = !data.photos.length;
      photoLink();
      $('#ownerRestoreBox').hidden = !data.canRestore;
      $('#ownerRestoreBox').open = false;
      detail.hidden = false;
    } catch (error) { if (active === session) message(error); }
  }
  async function restoreProduct(id, button) {
    if (!app.canRestore()) return app.toast('Save or reload the current catalogue before restoring products.', 'bad');
    button.disabled = true;
    try {
      await read('', { action: 'restore-product', id });
      await app.reloadCatalog();
      await refresh();
      app.toast('Product restored', 'ok');
    } catch (error) { message(error); }
    finally { button.disabled = false; }
  }

  now.addEventListener('click', async () => {
    now.disabled = true;
    try {
      await read('', { action: 'backup' });
      await refresh();
    } catch (error) { now.disabled = false; message(error); }
  });
  $('#ownerRefresh').addEventListener('click', async () => { await refresh(); await selectBackup(); });
  list.addEventListener('change', selectBackup);
  photos.addEventListener('change', photoLink);
  $('#ownerBackupVerify').addEventListener('click', async () => {
    if (!selected) return;
    const current = selected, version=selection, active=session, button=$('#ownerBackupVerify'), message=$('#ownerBackupVerification');
    button.disabled=true;
    try {
      let verified=0;
      for (const key of current.photos) {
        await read(backupPath(current.id)+'&verify=1&photo='+encodeURIComponent(key));
        if (active!==session || version!==selection) return;
        message.textContent=`Verified ${++verified} / ${current.photos.length} photos`;
      }
      if(active===session && version===selection) message.textContent=`All ${verified} archived photos passed checksum verification. Store data was readable.`;
    } catch(error) { if (active===session && version===selection) message.textContent='Verification stopped: '+error.message; }
    finally { if(active===session && version===selection) button.disabled=false; }
  });
  restore.addEventListener('submit', async event => {
    event.preventDefault();
    if (!selected || !app.canRestore()) return app.toast('Save or reload the current catalogue before restoring a backup.', 'bad');
    const confirm = restore.elements.confirm.value.trim();
    if (confirm !== 'RESTORE') return app.toast('Type RESTORE to confirm.', 'bad');
    const button = event.submitter;
    button.disabled = true;
    try {
      await read('', { action: 'restore-catalogue', id: selected.id, version: selected.version, confirm });
      await app.reloadCatalog();
      await refresh();
      await selectBackup();
      app.toast('Catalogue restored', 'ok');
    } catch (error) { message(error); }
    finally { button.disabled = false; }
  });
  window.SamaOwner = { setup, clear, refresh };
})();
