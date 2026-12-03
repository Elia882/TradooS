import os, re, json, sys
D = sys.argv[1]
OUT = sys.argv[2]
I = re.I
def nums(s): return [float(x) for x in re.findall(r'\d+(?:\.\d+)?', s)]

# (key, regex, param-regex-after-name -> list of params, defaults)
PAT = [
 ('hama', r'\bHAMA\b', [25, 20, 20]),
 ('precisiontrend', r'precision\s*trend', [14, 3]),
 ('spudfibo', r'spud\s*fib|daily\s*fib|fibo(?:nacci)?\s*pivot|jjn-fibo', []),
 ('autofib', r'auto\s*-?\s*fib|fibonacci\s*(?:algo|scalper|retracement)|retracement\s*find', [10]),
 ('barrysr', r'support\s*(?:and|&)\s*resist|barry|\bS&R\b|\bS/R\b|marketpro', [2]),
 ('rvwap', r'rolling\s*vwap', [20]),
 ('pdzone', r'premium\s*(?:and|&|/|-)?\s*discount', [100]),
 ('zlmacd', r'platinum\s*macd|zero\s*lag\s*macd', [12, 26, 9]),
 ('stochhist', r'stoch\w*\s*histo', [14, 3, 3]),
 ('pivotst', r'pivot\s*(?:point\s*)?super\s*trend', [2, 3, 10]),
 ('lsma', r'\bLSMA\b|least\s*squares|linear\s*regression\s*candles', [25]),
 ('mahl', r'(?:EMA|SMA|LWMA|MA)\s*\d*\s*(?:high|H/L|HL\b)|sonic\s*r|dragon|ma\s*high', [34]),
 ('coral', r'coral', [21, 0.4]),
 ('gaussian', r'gaussian', [20, 4]),
 ('supersmoother', r'super\s*smoother', [10]),
 ('itrend', r'instant\w*\s*trend', [0.07]),
 ('alligator', r'alligator', []),
 ('trendenv', r'trend\s*envelope', [14, 0.1]),
 ('silvertrend', r'silver\s*trend|\bSHI\b', [3, 9]),
 ('hasmoothed', r'h[ea]i?ke?i?n\s*a?s?c?h?i\s*smoothed|heiken\s*aschi\s*smoothed', [6, 2]),
 ('sweetspots', r'sweet\s*spot|round\s*number|psych', []),
 ('daylevels', r'daily\s*open|\bADR\b|previous\s*day\s*high|daily\s*range', [14]),
 ('structure', r'\bBOS\b|choch|market\s*structure', [5]),
 ('dss', r'\bDSS\b|double\s*smoothed\s*stoch', [13, 8]),
 ('stochrsi', r'stoch\w*\s*rsi', [14, 14, 3, 3]),
 ('damiani', r'damiani', [13, 20, 40, 100]),
 ('roc', r'rate\s*of\s*change|\bROC\b', [12]),
 ('bullsbears', r'bulls?\s*power|bears?\s*power', [13]),
 ('bwmfi', r'market\s*facilitation', []),
 ('stddev', r'standard\s*deviation|std\s*dev', [20]),
 ('cog', r'cent(?:er|re)\s*of\s*gravity|\bCOG\b', [10]),
 ('cybercycle', r'cyber\s*cycle', [0.07]),
 ('tmo', r'\bTMO\b|true\s*momentum', [14, 5, 3]),
 ('ash', r'absolute\s*stren', [9, 3]),
 ('vq', r'volatility\s*quality', [9]),
 ('tdfi', r'trend\s*direction\s*&?\s*(?:and\s*)?force|\bTDFI\b', [13]),
 ('tsi', r'ergodic|\bTSI\b|true\s*strength', [25, 13, 13]),
 ('bbpct', r'%B\b|BB\s*width|bandwidth|bollinger\s*bands?\s*w\b|bbflat', [20, 2]),
 ('maangle', r'angle', [34]),
 ('ttf', r'\bTTF\b|trend\s*trigger', [15]),
 ('chop', r'chop(?:piness)?', [14]),
 ('squeeze', r'squeeze', [20]),
 ('lorentzian', r'lorentzian', [8]),
 ('bbstop', r'bb\s*stop|bollinger\s*bands?\s*stop', [20, 2]),
 ('bb', r'bollinger|بولنجر|\bBB\b|\bBBands?\b', [20, 2]),
 ('keltner', r'keltner|كيلتنر', [20, 2]),
 ('donchian', r'donchian|turtle|دونشيان|price channel|super\s*signals?\s*channel', [20]),
 ('envelopes', r'envelope', [14, 0.1]),
 ('psar', r'parabolic|\bpsar\b|\bSAR\b|tfpsar', [0.02, 0.2]),
 ('supertrend', r'super\s*trend|سوبر\s*ترند|سوبرترند', [10, 3]),
 ('halftrend', r'half\s*trend', [2]),
 ('utbot', r'ut\s*bot', [1, 10]),
 ('ssl', r'\bSSL\b', [10]),
 ('gannhilo', r'gann\s*hi-?lo|gann\s*activator|hilo', [10]),
 ('trendmagic', r'trend\s*magic', [20, 1, 5]),
 ('rangefilter', r'range\s*filter', [100, 3]),
 ('alphatrend', r'alpha\s*trend', [14, 1]),
 ('chandelier', r'chandelier', [22, 3]),
 ('voltystop', r'volty|\bWATR\b', [10, 4]),
 ('ichimoku', r'ichimoku|kumo|tenkan|kijun|إيشيموكو|ايشيموكو', [9, 26, 52]),
 ('vwap', r'\bvwap\b', []),
 ('ha', r'heiken|heikin|\bhama\b|هايكن|هايكين', []),
 ('tmabands', r'\bTMA\b|triangular|centered\s*tma|tma\s*cg|tma\s*bands|cg\s*madlen', [20, 2]),
 ('nwe', r'nadaraya|kernel\s*regression', [8, 3]),
 ('linreg', r'regression|انحدار', [50]),
 ('pivots', r'pivot(?!\s*super)|بيفوت|محوري', []),
 ('fractals', r'fractal|فراكتل|semafor', [2]),
 ('zigzag', r'zig\s*-?\s*zag|زيج|arrzz', [12]),
 ('macd', r'\bMACD\b|ماكد', [12, 26, 9]),
 ('rsioma', r'rsioma', [14, 21]),
 ('laguerre', r'laguerre', [0.7]),
 ('rsx', r'\bRSX\b', [14]),
 ('rsi', r'\bRSI\b(?!\s*OMA)', [14]),
 ('woodiecci', r'woodie|doublecci', [14, 6]),
 ('cci', r'\bCCI\b', [14]),
 ('stoch', r'stoch|ستوكاستك|ستوكاستيك', [5, 3, 3]),
 ('adx', r'\bADX\b|\bDMI\b|\+DI', [14, 20]),
 ('mfi', r'\bMFI\b|money\s*flow', [14]),
 ('williams', r'williams?\s*%?\s*R\b|\bWPR\b|%R\b', [14]),
 ('ao', r'awesome|\bAO\b', []),
 ('ac', r'accelerator', []),
 ('momentum', r'\bmomentum\b(?!\s*ghost)|مؤشر\s*الزخم|مومنتم', [14]),
 ('trix', r'\btrix\b', [14]),
 ('fisher', r'fisher|fisch|solar\s*wind|starlight', [10]),
 ('stc', r'schaff|\bSTC\b', [10, 23, 50]),
 ('qqe', r'\bQQE', [14, 5, 4.236]),
 ('tdi', r'\bTDI\b|traders\s*dynamic', [13, 2, 7]),
 ('wavetrend', r'wave\s*trend|trend\s*wave', [10, 21]),
 ('demarker', r'demarker|super\s*dem\b', [14]),
 ('rvi', r'\bRVI\b|relative\s*vigor', [10]),
 ('kvo', r'klinger|\bKVO\b', [34, 55, 13]),
 ('wae', r'waddah', [150, 20]),
 ('aroon', r'aroon', [14]),
 ('obv', r'\bOBV\b', [20]),
 ('gmma', r'GMMA|guppy|rainbow', []),
 ('t3', r'\bT3', [8]),
 ('zlema', r'ZLSMA|zero\s*lag|non\s*-?lag|nonlag', [32]),
 ('jma', r'jurik|\bJMA\b', [14]),
 ('kalman', r'kalman', [0.01, 1]),
 ('frama', r'\bFRAMA\b', [16]),
 ('kama', r'\bKAMA\b', [10]),
 ('mama', r'\bMAMA\b|\bFAMA\b|\bmesa\b', [0.5, 0.05]),
 ('alma', r'\bALMA\b', [21]),
 ('vidya', r'vidya', [14]),
 ('hma', r'\bHMA\b|\bhull\b|big\s*trend', [21]),
]
MA_RE = re.compile(r'\b(EMA|SMA|LWMA|WMA|SMMA|LMA|MA)\s*[\(\-]?\s*((?:\d{1,3}(?:\s*[,،/]\s*|\s+و\s*|\s*,\s*|\s+))*\d{1,3})\b', I)
ARMA_RE = re.compile(r'(?:متوسط(?:ات)?\s*(?:متحرك(?:ة)?)?\s*(?:أسي|بسيط)?\s*(?:بفترة|فترة)?\s*)(\d{1,3})')
STOPWORDS = set('ATR PERIOD SYMBOL CHANGER MOVING AVERAGE LWMA BANDS DIRECTION SHIFT MTF SMOOTHED BAR CANDLE CANDLES PRICE OHLC TIME ZONE TRENDLINE CROSSOVER SENSITIVITY HL2 COLOR ENTRY AI STRONG PRIMARY CONTINUATION WINDOW LINES STYLE METER SETTINGS VERSION FREE PRO V2 V3 V4 V5 ETHUSD EURGBP AUDNZD USDCHF CADCHF NAS100 NASDAQ100 US500 GER40 DAX THE AND OR WITH FOR OF TO IN ON BY AT IS BUY SELL LONG SHORT TP SL TP1 TP2 TP3 USD EUR GBP JPY AUD NZD CAD CHF XAU XAUUSD EURUSD GBPUSD USDJPY GBPJPY AUDUSD NZDUSD EURJPY AUDJPY MT4 MT5 METATRADER TRADINGVIEW GMT EST UTC PIPS PIP M1 M5 M15 M30 H1 H4 D1 W1 RAR ZIP PDF EA ECN NASDAQ US30 US100 BTCUSD INDICATOR INDICATORS TEMPLATE TEMPLETE SUBMIT CLOSE HIGH LOW OPEN DEFAULT ARROW ARROWS SIGNAL SIGNALS DASHBOARD ALERT ALERTS FILTER TREND STRATEGY SYSTEM TRADING SCALPING FOREX MIN MA EMA SMA'.split())

def known(s):
    for k, r, _ in PAT:
        if re.search(r, s, I): return k
    if MA_RE.search(s): return 'ma'
    return None

def section(text, names):
    lines = text.splitlines(); out = []; on = False
    for ln in lines:
        h = re.match(r'^\s*([^:\-\*]{2,40}):\s*(.*)$', ln)
        if h and any(n in h.group(1) for n in names):
            on = True; out.append(h.group(2)); continue
        if on and h and not ln.strip().startswith('-'): on = False
        if on: out.append(ln)
    return '\n'.join(out)

def parse(fn):
    t = open(os.path.join(D, fn), encoding='utf-8').read()
    lines = t.splitlines()
    m = re.match(r'^\s*(\d+)#\s*(.*)$', lines[0])
    num = re.match(r'^(\d+[a-z]?)', fn).group(1)
    title = (m.group(2) if m else re.sub(r'^\d+[a-z]?\s*-\s*|\.txt$', '', fn)).strip()
    url = (re.search(r'https?://\S+', t) or [None])[0] if re.search(r'https?://\S+', t) else None
    tf = ''
    mt = re.search(r'(?:الفريم|الإطار الزمني|التايم فريم|Timeframe|Time frame)[^:\n]*:\s*([^\n]+)', t, I)
    if mt: tf = mt.group(1).strip()[:60]
    pairs = ''
    mp = re.search(r'(?:الأزواج|الأدوات|الأصول|Currency pairs|Pairs)[^:\n]*:\s*([^\n]+)', t, I)
    if mp: pairs = mp.group(1).strip()[:80]
    rules = section(t, ['شراء', 'بيع', 'دخول', 'قواعد', 'الشروط', 'إشارة', 'Buy', 'Sell', 'Long', 'Short', 'الخروج', 'فلتر'])
    setup = section(t, ['المؤشرات', 'المكونات', 'مؤشرات', 'Indicators', 'الإعداد', 'إعداد', 'الأدوات'])
    body = (setup + '\n' + rules) if len(setup + rules) > 80 else t
    comps = []
    seen = set()
    if not any(re.search(r, body, I) for _, r, _ in PAT) and not MA_RE.search(body): body = t
    for k, r, d in PAT:
        mm = re.search(r, body, I)
        if not mm or k in seen: continue
        if k == 'bb' and 'bbstop' in seen and not re.search(r'bollinger(?!\s*bands?\s*stop)', body, I): continue
        if k == 'cci' and 'woodiecci' in seen: continue
        if k == 'tmabands' and re.search(r'\bTMA\b', body) is None and not re.search(r'triangular|tma\s*cg|tma\s*bands|cg\s*madlen', body, I): continue
        seen.add(k)
        after = body[mm.end(): mm.end() + 40]
        pm = re.match(r'\s*[\(\[]?\s*(?:(?:بفترة|فترة|الفترة|period|length|بإعداد|إعداد|بإعدادات|إعدادات|settings?)\s*[:=]?\s*)?((?:\d+(?:\.\d+)?\s*[,،/;]\s*)*\d+(?:\.\d+)?)', after, I)
        params = list(d)
        if pm:
            got = nums(pm.group(1))
            for i, v in enumerate(got[: len(params) or 3]):
                if i < len(params): params[i] = v
                else: params.append(v)
        comps.append({'k': k, 'p': params})
    # moving averages with periods
    mas = []
    for mm in MA_RE.finditer(body):
        typ = mm.group(1).upper(); typ = 'SMA' if typ == 'MA' else ('WMA' if typ in ('LWMA', 'LMA') else typ)
        for v in nums(mm.group(2)):
            v = int(v)
            if 2 <= v <= 400 and (typ, v) not in mas: mas.append((typ, v))
    if mas:
        mas = sorted(mas, key=lambda x: x[1])[:6]
        comps.insert(0, {'k': 'ma', 'p': [[a, b] for a, b in mas]})
    # thresholds
    th = {}
    for name, key in [('RSI', 'rsi'), ('CCI', 'cci'), ('ADX', 'adx'), ('MFI', 'mfi'), ('RSIOMA', 'rsioma'), ('Stoch', 'stoch'), ('Laguerre', 'laguerre')]:
        for side, words in [('buy', ['شراء', 'Buy', 'Long', 'صاعد']), ('sell', ['بيع', 'Sell', 'Short', 'هابط'])]:
            pass
    def thr(name):
        vals = []
        for mm in re.finditer('(?:' + name + ')' + r'[^\n]{0,25}?(>|<|≥|≤|أكبر من|أعلى من|فوق|أقل من|أدنى من|تحت|يتجاوز|يعبر|يقطع)\s*(-?\d+(?:\.\d+)?)', body, I):
            op = mm.group(1); v = float(mm.group(2))
            op = '>' if op in ('>', '≥', 'أكبر من', 'أعلى من', 'فوق', 'يتجاوز') else '<' if op in ('<', '≤', 'أقل من', 'أدنى من', 'تحت') else 'x'
            vals.append([op, v])
        return vals[:6]
    for name, key in [(r'\bRSI\b', 'rsi'), (r'\bCCI\b', 'cci'), (r'\bADX\b', 'adx'), (r'\bMFI\b', 'mfi'), (r'RSIOMA', 'rsioma'), (r'stoch\w*', 'stoch'), (r'laguerre', 'laguerre'), (r'williams|WPR|%R', 'williams')]:
        v = thr(name)
        if v: th[key] = v
    mode = {}
    if re.search(r'ارتداد|يرتد|يلمس|لمس|touch|bounce|عكسي|contrarian|reversal|انعكاس', body, I): mode['rev'] = 1
    if re.search(r'اختراق|breakout|يكسر|كسر', body, I): mode['brk'] = 1
    # unmapped names in indicator section
    ind = section(t, ['المؤشرات', 'المكونات', 'مؤشرات', 'Indicators', 'الإعداد'])
    unk = []
    for ln in ind.splitlines():
        for part in re.split(r'[؛;،,]|\s+و\s+', ln):
            part = part.strip(' -*•\t')
            lat = ' '.join(re.findall(r"[A-Za-z][A-Za-z0-9\-\+_'\.]*", part)).strip()
            if len(lat) < 3: continue
            if known(lat): continue
            words = [w for w in lat.split() if w.upper().strip('.') not in STOPWORDS]
            if not words: continue
            if all(re.fullmatch(r'[A-Z]{6}', w) for w in words): continue
            name = ' '.join(words)[:40]
            if name not in unk: unk.append(name)
    return {'id': num, 'title': title, 'url': url, 'tf': tf, 'pairs': pairs, 'comps': comps, 'th': th, 'mode': mode, 'unk': unk[:8], 'text': t}

res = []
for fn in sorted(os.listdir(D)):
    if fn.endswith('.txt'): res.append(parse(fn))
open(OUT, 'w', encoding='utf-8').write("'use strict';\n/* The user's strategy files (Arabic), parsed at build time by strattool/parse.py */\nTDS.STRATS = " + json.dumps(res, ensure_ascii=False, separators=(',', ':')) + ';\n')
import collections
c = collections.Counter(x['k'] for r in res for x in r['comps'])
print(len(res), 'strategies'); print(c.most_common())
print('no comps:', sum(1 for r in res if not r['comps']))
print('with unknown:', sum(1 for r in res if r['unk']))
cu = collections.Counter(u for r in res for u in r['unk']); print(cu.most_common(60))
