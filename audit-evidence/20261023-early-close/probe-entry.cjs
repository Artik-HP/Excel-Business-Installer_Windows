const fs=require('fs'),p=require('path'),{pathToFileURL}=require('url');
const {app,dialog,ipcMain}=require('electron');
const started=Date.now(),events=[];
const record=(event,extra={})=>{events.push({event,ms:Date.now()-started,...extra});fs.writeFileSync(process.env.SF_CLOSE_PROBE_LOG,JSON.stringify({pid:process.pid,events},null,2));};
dialog.showMessageBox=async(_win,options)=>{record('warning',{message:options.message});return{response:2,checkboxChecked:false};};
dialog.showErrorBox=(title,message)=>record('error',{title,message});
ipcMain.on('storeflow:closeReady',(_e,ready)=>record('renderer-guard-ready',{ready}));
ipcMain.on('storeflow:closeReply',(_e,token,ok)=>record('close-reply',{token,ok}));
app.on('browser-window-created',(_event,win)=>{
  record('window-created');const send=win.webContents.send.bind(win.webContents);
  win.webContents.send=(channel,...args)=>{if(channel==='storeflow:prepareClose')record('prepare-sent',{token:args[0]});return send(channel,...args);};
  win.webContents.once('dom-ready',()=>record('dom-ready'));
  win.webContents.once('did-finish-load',()=>record('did-finish-load'));
  setImmediate(()=>{record('close-requested');win.close();});
});
app.on('will-quit',()=>record('will-quit'));
const watchdog=setTimeout(()=>{record('watchdog');app.exit(77);},35000);watchdog.unref();
record('entry');void import(pathToFileURL(p.join(process.env.SF_CLOSE_PROJECT,'dist/main/main.js')).href).catch(e=>{record('import-error',{message:e.message});app.exit(78);});
