// Run with node dev/root-choice.mjs and playwright-core with Chromium installed.
// --display-only skips the detach and delete controls. CHROMIUM_PATH selects a local browser.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { createServer as vite } from 'vite'

const entry = 'src/app.tsx'
const app = await vite({
  configFile: false,
  optimizeDeps: { entries: [entry], exclude: ['kehikot-agent-kit'], include: ['react', 'react-dom/client', 'react/jsx-dev-runtime'] },
  resolve: { alias: { '@': process.cwd() + '/src' }, dedupe: ['react', 'react-dom'] },
  server: { host: '127.0.0.1', port: 0, hmr: false },
})
await app.listen()
const url = app.resolvedUrls.local[0]
const host = createServer((_, res) => {
  res.setHeader('content-type','text/html')
  res.end(`<iframe width="800" height="600" sandbox="allow-scripts allow-forms allow-popups allow-same-origin" src="${url}chooser"></iframe>`)
}).listen(0,'127.0.0.1')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', m => { if (m.text().includes('allow-modals')) errors.push(m.text()) })
  // Keep the real Sessions lifecycle, replacing only the terminal transport.
  await page.route('**/src/view/terminal-view.tsx*', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'export function keyGate() {} export function TerminalView(props) { window.term = props; return null }',
  }))
  await page.route(url+'chooser', route => route.fulfill({contentType:'text/html',body:`<div id="root"></div><script type="module">
    import React from '/node_modules/.vite/deps/react.js'
    import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js'
    import {Sessions} from '/${entry}'
    window.calls=[]
    let ids=['A','B','C']
    let owner='B'
    window.reorder=()=>{ids=ids.slice().reverse(); refresh()}
    const api={
      feed:(_, callbacks)=>{ window.refresh=()=>callbacks.sessions() },
      rekey:async()=>({}),
      detach:async(...args)=>{ calls.push(args); ids=ids.filter(id=>id!==args[2]) },
      deleteOther:async(...args)=>{
        calls.push(args)
        if (!args[3]) return {outcome:'ask',lost:'Remove A?',reviewed:'review-A'}
        ids=ids.filter(id=>id!==args[2])
        return {outcome:'deleted',said:'Removed'}
      },
      place:async(_, key)=>({attached:ids,own:key==='cold'?null:owner,current:key==='cold'?null:owner,others:[],sessions:[
        {id:'A',label:'Old task',task:true},{id:'B',label:'Parent'},{id:'C',label:'Other'}].filter(row=>ids.includes(row.id)).sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id)),program:{found:true,looked:[]}}),
      assign:async(...args)=>{ calls.push(args); if(calls.length===1) throw Error('Attachments changed'); ids=['B'] }
    }
    const root=ReactDOM.createRoot(document.querySelector('#root'))
    window.show=key=>root.render(React.createElement(Sessions,{theme:'light',at:{projectPath:'/project',projectId:null,key,kehikkoId:null,partNames:{},parts:[],epic:null},api}))
    window.conflict=()=>{ids=['A','B','C']; owner=null; refresh()}
    show('cold')
  </script>`}))
  await page.goto('http://127.0.0.1:'+host.address().port)
  const frame=page.frames()[1]
  const button=name=>frame.getByRole('button',{name})
  const choose=()=>button(/Current · Own.*Parent/).click()
  const manage=()=>button('Manage conversations').click()
  await button('Manage conversations').waitFor()
  const recovery = frame.locator('[data-attachment-recovery]')
  await recovery.filter({ hasText: 'More than one conversation is attached.' }).waitFor()
  await recovery.getByText('Open Manage conversations in the header.').waitFor()
  assert.equal(await frame.locator('[data-detach]').count(),0)
  assert.equal(await frame.evaluate(() => Boolean(window.term)), false)
  await frame.evaluate(() => window.show('root'))
  await button('Manage conversations').waitFor()
  await manage()
  assert(await button(/Task.*Old task/).isDisabled())
  await choose()
  assert.deepEqual(await frame.evaluate(()=>window.calls),[])
  await button('Cancel').click()
  await choose()
  await frame.evaluate(() => window.show('other'))
  await button('Cancel').waitFor({ state: 'hidden' })
  await frame.evaluate(() => window.show('root'))
  await manage()
  await choose()
  await button('Keep B').click()
  await frame.getByRole('alert').filter({ hasText: 'Attachments changed' }).waitFor()
  assert.deepEqual(await frame.evaluate(() => window.calls), [['/project', 'root', 'B', true, undefined, ['A', 'B', 'C']]])
  await frame.evaluate(() => window.reorder())
  await frame.waitForFunction(() => document.querySelector('[data-detach]')?.title.includes('Detach C'))
  await frame.getByRole('alert').filter({ hasText: 'Attachments changed' }).waitFor()
  assert.equal(await frame.evaluate(() => Boolean(window.term)), false)
  await button('Cancel').click()
  await choose()
  await button('Keep B').click()
  await button('Manage conversations').waitFor()
  assert.equal(await frame.evaluate(() => Boolean(window.term)), false)
  await manage()
  await button(/Resume Parent/).click()
  await frame.waitForFunction(() => window.term?.target.session === 'B')
  await frame.evaluate(() => window.term.onStanding({ at:'closed', code:1000, why:'Stopped' }))
  await button('Resume').click()
  await button('Resume').waitFor({state:'hidden'})
  assert.equal(await frame.evaluate(() => window.term.target.session), 'B')
  await frame.evaluate(() => {
    window.term.onStanding({at:'live'})
    window.liveView=document.querySelector('[data-view="B"]')
    window.conflict()
  })
  await recovery.waitFor({state:'hidden'})
  await frame.evaluate(() => window.term.onStanding({ at:'closed', code:4403, why:'Attachments changed' }))
  await recovery.filter({ hasText: 'Attachments changed' }).waitFor()
  await recovery.getByText('Open Manage conversations in the header.').waitFor()
  await frame.locator('[data-ended]').waitFor({state:'hidden'})
  assert.equal(await frame.locator('[data-detach]').count(),0)
  await manage()
  await button(/Task.*Old task/).waitFor()
  assert.equal(await frame.locator('[data-detach]').count(), 3)
  assert(await frame.evaluate(() => window.liveView?.isConnected && !window.liveView.hidden && window.calls.length === 2))
  if (!process.argv.includes('--display-only')) {
    await frame.getByTitle('Detach A and keep history').click()
    await frame.evaluate(() => window.reorder())
    await frame.waitForFunction(() => document.querySelector('[data-detach]')?.title.includes('Detach C'))
    await button(/^Detach A$/).click()
    await button('Manage conversations').waitFor()
    assert.deepEqual(await frame.evaluate(() => window.calls.at(-1)), ['/project','root','A'])
    assert(await frame.evaluate(() => window.liveView.isConnected))
    await frame.evaluate(() => window.conflict())
    await frame.locator('[data-ended]').waitFor({state:'hidden'})
    await manage()
    await frame.locator('[data-others-toggle]').click()
    await frame.locator('[data-other="A"] [data-delete-other]').click()
    await frame.getByRole('alertdialog').waitFor()
    await frame.evaluate(() => window.reorder())
    await frame.waitForFunction(() => document.querySelector('[data-detach]')?.title.includes('Detach C'))
    await frame.locator('[data-delete-yes]').click()
    await button('Manage conversations').waitFor()
    assert.deepEqual(await frame.evaluate(() => window.calls.slice(-2)), [
      ['/project','root','A',false,undefined], ['/project','root','A',true,'review-A'],
    ])
    assert(await frame.evaluate(() => window.liveView.isConnected))
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  host.close()
  await app.close()
}
