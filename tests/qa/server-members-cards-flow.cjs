'use strict';

async function verifyMemberCards({ host, memberEvaluate, waitFor, check, win, fs, path, artifacts }) {
  await host("qaNavigation.showView('plugin-server-sync-members-view')");
  await memberEvaluate('scrollTo(0,0)');
  check(await memberEvaluate("(()=>{const cards=[...document.querySelectorAll('article.member-card')];return cards.length===3&&document.getElementById('member-list').getAttribute('role')==='list'&&cards.every(card=>card.getAttribute('role')==='listitem'&&card.querySelector('.member-avatar')?.textContent&&card.querySelector('h3')?.textContent&&card.querySelector('.member-status')?.textContent&&card.querySelector('.member-access li')&&card.querySelector('[data-action=edit]'))&&document.querySelector('[data-id=qa-created] .member-status').textContent==='Revoked'&&document.querySelector('[data-id=qa-computer] .member-self').textContent==='You'})()"), 'Member cards show identity, status, permissions and account actions as an accessible list');
  for (const mode of ['day', 'white', 'night']) {
    await host(`qaState.settings.appearance.mode=${JSON.stringify(mode)};qaNavigation.applyAppearanceSnapshot({mode:${JSON.stringify(mode)}});qaBridge.broadcastAppContext('appearance')`);
    await waitFor(() => memberEvaluate(`document.documentElement.dataset.theme===${JSON.stringify(mode)}`), `Members theme ${mode}`);
    for (const width of [1024, 1280]) {
      win.setSize(width, 1000); await new Promise(resolve => setTimeout(resolve, 100));
      check(await memberEvaluate("(()=>{const cards=[...document.querySelectorAll('.member-card')],boxes=cards.map(card=>card.getBoundingClientRect());return boxes.length===3&&Math.abs(boxes[0].top-boxes[1].top)<1&&boxes[1].left>boxes[0].right&&document.documentElement.scrollWidth<=innerWidth+1&&cards.every((card,index)=>{const box=boxes[index];return box.left>=0&&box.right<=innerWidth&&[...card.querySelectorAll('button')].every(button=>{const action=button.getBoundingClientRect();return action.left>=box.left&&action.right<=box.right&&action.bottom<=box.bottom})})})()"), `Member cards form a grid and keep controls inside each card at ${mode} ${width}px desktop`);
    }
    await fs.writeFile(path.join(artifacts, `members-cards-${mode}.png`), (await win.webContents.capturePage()).toPNG());
    if (mode === 'day') {
      const frame = await host("(()=>{const box=document.querySelector('#plugin-server-sync-members-view iframe').getBoundingClientRect();return {x:box.x,y:box.y}})()");
      const content = await memberEvaluate("(()=>{const main=document.querySelector('main').getBoundingClientRect(),list=document.getElementById('member-list').getBoundingClientRect();return {x:main.x,y:main.y,width:main.width,height:list.bottom-main.y+16}})()");
      const rect = {x:Math.floor(frame.x+content.x),y:Math.floor(frame.y+content.y),width:Math.floor(content.width),height:Math.ceil(content.height)};
      await fs.writeFile(path.join(artifacts, 'members-cards-preview.png'), (await win.webContents.capturePage(rect)).toPNG());
    }
  }
  await fs.copyFile(path.join(artifacts, 'members-cards-night.png'), path.join(artifacts, 'members.png'));
}

module.exports = { verifyMemberCards };
