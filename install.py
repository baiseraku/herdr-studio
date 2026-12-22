import json
import shutil
import subprocess
from pathlib import Path

home = Path.home()/'.config/herdr-app'
def load(name):
    return json.loads((home/name).read_text())
def write(name, data):
    Path(name).write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n')

# Share the native drawing tools without the Ferret preview panel or export store.
def build_tool(name, inputs):
    target = Path('build') / name
    if not target.exists() or any(p.stat().st_mtime > target.stat().st_mtime for p in inputs):
        subprocess.run(['swiftc', *inputs, '-o', target], check=True)

Path('build').mkdir(exist_ok=True)
Path('.cache').mkdir(exist_ok=True)
source = Path('vendor/ferret')
models = Path('.cache/MarkModels.swift')
core = (source/'PreviewAnnotationModels.swift').read_text().split('struct PreviewAnnotationExport {')[0]
if not models.exists() or models.read_text() != core:
    models.write_text(core)
build_tool('annotate', [Path('Annotate.swift'), models, source/'PreviewAnnotationDrawing.swift',
                        source/'PreviewAnnotationOverlay.swift'])
build_tool('web', [Path('Web.swift')])
build_tool('render', [Path('Render.swift')])

base = load('layouts/main.json')
terminal = base['children'][1]['children'][1]['children'][1]['children'][0]
terminal['id'] = 'terminal'
terminal['min'] = 90
terminal['background'] = 'surface'
terminal['content']['pane']['lone'] = False
def block(name, **kw):
    return dict(id=name,type='block',content=dict(mod='studio',props=dict(part=name)),**kw)

terminal['content']['pane']['background']='surface'
terminal['content']['pane']['border']['color']='surface'
card = dict(radius=16, shadow='md', background='surface', padding=5)
layout = dict(window_blur=True, colors={'background':'#00000000','canvas':'#00000000'}, id='root',title='Studio',type='row',titlebar='none',traffic_lights=[22,25],
    theme=dict(light='studio-light',dark='studio-dark'),background='chrome',
    terminal_opacity=0,terminal_padding=[12,12],link_handlers=['studio'],
    divider=dict(width=1,color='#00000000',hover='accent',active='accent'),
    children=[
        dict(id='sidebar',type='column',size=dict(px=218),min=192,max=420,children=[
            block('brand',window_drag=True,size=dict(px=46)),block('sessions')]),
        block('preview',min=24,size=dict(weight=10),**card),
        dict(id='main',type='column',size=dict(weight=10),min=295,resizable=False,**card,
             children=[block('terminal-title',window_drag=True,size=dict(px=46)),terminal])])
workspace = dict(id='workspace', type='row', children=layout.pop('children'),
                 divider=layout.pop('divider'), padding=[10,10], gap=10, min=160)
layout.update(type='column', resizable=False, children=[
    workspace, block('status',size=dict(px=36),resizable=False)])
write('layouts/studio.json',layout)
for mode, colors in [('light','f6f7fb ffffff eceff6 e2eafe e0e5ef 3457c5 202a40 606e86'),('dark','141821 191e29 252d3c 28385c 303849 9db9ff e6ebf5 a2aec4')]:
    t=load('themes/cockpit-chat'+('-light' if mode=='light' else '')+'.json')
    t['colors'].update(dict(zip('chrome background hover selected border accent foreground muted'.split(),['#'+v for v in colors.split()])))
    for k in ('background','foreground'):
        t[k]=t['colors'][k]
    t['colors']['canvas']='#00000000'
    t['colors']['chrome']='#edf2fbac' if mode=='light' else '#101522ad'
    extra='ffffff ffffff ffffff e8edf6 8491a6 3859c6 ffffff 405fd0 99520b 138261 8995aa' if mode=='light' else '202735 252d3e 202735 30394e 8392ac 9db9ff 141821 a1b6ff f6bd6a 68dcb8 8291ac'
    t['colors'].update(dict(zip('surface raised popover input dim solid solid_foreground working blocked done idle'.split(),['#'+v for v in extra.split()])))
    t['colors']['surface']=t['background']
    t['cursor']=t['colors']['accent']
    t['selection']=t['colors']['selected']
    write('themes/studio-'+mode+'.json',t)
# Extract the installed app icon for the compact brand mark.
icon=home/'mods/studio/herdr.png'
icon.parent.mkdir(exist_ok=True,parents=True)
subprocess.run(['/usr/bin/sips','-s','format','png','-Z','96',
                '/Applications/Herdr.app/Contents/Resources/Herdr.icns','--out',str(icon)],
               check=True,stdout=subprocess.DEVNULL)
for path in [*Path('themes').glob('studio*.json'),*Path('mods/studio').glob('*.*'),Path('layouts/studio.json')]:
    (home/path).parent.mkdir(exist_ok=True,parents=True)
    if not (home/path).exists() or path.read_bytes() != (home/path).read_bytes():
        shutil.copy2(path,home/path)
for name in ('render','web','annotate'):
    src=Path('build')/name
    dest=home/'mods/studio'/name
    if not dest.exists() or dest.read_bytes()!=src.read_bytes():
        shutil.copy2(src,dest)
