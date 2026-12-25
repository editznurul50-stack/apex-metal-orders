"""Run before every push. Puts each file's fingerprint in index.html so that browsers load a changed file at once."""
import hashlib, os, re
os.chdir(os.path.dirname(os.path.abspath(__file__)))
v = lambda f: hashlib.sha256(open(f, 'rb').read()).hexdigest()[:10]
h = open('index.html', encoding='utf-8').read()
h = re.sub(r'(src|href)="((?:vendor/)?[\w.]+\.(?:js|css))(?:\?v=\w+)?"', lambda m: f'{m[1]}="{m[2]}?v={v(m[2])}"', h)
# one fingerprint for the files that are asked for without a version (logos, export tools), so that devices renew their kept copy
rest = sorted(f for f in os.listdir('.') + ['vendor/' + x for x in os.listdir('vendor')] if f.endswith(('.svg', '.woff2', '.js')))
h = re.sub(r'(<meta name="files" content=")\w*', lambda m: m[1] + hashlib.sha256(''.join(v(f) for f in rest).encode()).hexdigest()[:10], h)
open('index.html', 'w', encoding='utf-8').write(h)
