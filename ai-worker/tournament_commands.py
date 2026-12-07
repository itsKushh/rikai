"""Resolve frequent French/English commands locally on the confirmed transcript."""
from datetime import date, timedelta
import re
import unicodedata

def fold(text):
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(c)).replace("’","'")

NUM = {}
for words in ("zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize".split(),
              "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()):
    NUM.update({w:i for i,w in enumerate(words)})
for i,(fr,en) in enumerate(zip(("vingt","trente","quarante","cinquante","soixante"),("twenty","thirty","forty","fifty","sixty")),2):
    NUM[fr]=NUM[en]=i*10
NUM.update(une=1, cent=100, hundred=100, seventy=70, eighty=80,ninety=90)
NUM.update({"quatre-vingts":80,"quatre-vingt":80,"soixante-dix":70,"quatre-vingt-dix":90,"one hundred":100})
NUM_PATTERN=re.compile(r"\b(?:"+"|".join(re.escape(w) for w in sorted(NUM,key=len,reverse=True))+r")\b")
def numbers(text):
    return NUM_PATTERN.sub(lambda m:str(NUM[m[0]]),fold(text).replace("pour cent","%"))

RANKS={"premier":1,"premiere":1,"premiers":1,"premieres":1,"first":1,"1er":1,"1st":1,"deuxieme":2,"deuxiemes":2,"second":2,"secondes":2,"2nd":2,"troisieme":3,"troisiemes":3,"third":3,"3rd":3}
STAGE_WORDS={"sixteenth":r"seiziemes?(?: de finale)?|round of 32","eighth":r"huitiemes?(?: de finale)?|round of 16","quarter":r"quarts?(?: de finales?)?|quarter(?:[ -]?finals?|s)?","semi":r"demi(?:es|s)?[ -]finales?|semi(?:[ -]?finals?|s)?","reset":r"reset(?: de (?:la )?grande finale)?","grand":r"grande? final[es]*","final":r"final(?:e|es|s)?"}
STAGES=re.compile(r"\b(?:"+"|".join("(?P<"+k+">"+v+")" for k,v in STAGE_WORDS.items())+r")\b")
BO=re.compile(r"\b(?:bo|b[ .-]?o|best[ -]of)[ -]?(\d{1,3})\b")
CASH=re.compile(r"\b(?:(?:cash|cache)[ -]?(?:pri[czs]e|prize)|cagnotte|prize pool|cash pool|dotation|prize money|pot commun)\b")
MONEY=re.compile(r"(\d+(?:[ \u202f\xa0]\d{3})*(?:[.,]\d{1,2})?)\s*(€|euros?\b|eur\b|usd\b|dollars?\b|gbp\b|cad\b|chf\b)")
TOP=re.compile(r"\btop\s*(\d{1,2})\b")
SHARE=re.compile(r"(\d+(?:[.,]\d{1,2})?)\s*(?:%|pour cent|percent)")

def cash_command(s, context):
    money=MONEY.search(s)
    shares=list(SHARE.finditer(s))
    if not (CASH.search(s) or (money and (TOP.search(s) or shares)) or
            ((TOP.search(s) or "podium" in s or shares) and re.search(r"repart|partag|split|divis|distrib|percent|%",s))):
        return None
    patch={}
    if money:
        amount=float("".join(money[1].split()).replace(",","."))
        unit=money[2].upper()
        patch["settings"]={"prize":amount,"currency": "EUR" if unit in ("€","EURO","EUROS","EUR") else "USD" if unit.startswith("DOLLAR") else unit}
    tops=list(dict.fromkeys(int(m[1]) for m in TOP.finditer(s)))
    if not tops:
        tops=list(dict.fromkeys(RANKS[m[0]] for m in re.finditer(r"\b(?:"+"|".join(RANKS)+r")\b",s)))
    podium="podium" in s or "top" in s or re.search(r"\b(?:les |the )?(\d+) (?:premier|first)",s)
    if len(tops)<=1 and podium:
        # "le top 3" with a distribution means places 1 through 3.
        n=3 if "podium" in s else tops[0] if tops else int(podium[1]) if isinstance(podium,re.Match) else 0
        if n>1 and not (len(shares)==1 and float(shares[0][1].replace(",","."))!=100):
            tops=list(range(1,n+1))
    unequal=bool(re.search(r"non[ -]?(?:equitable|egal)|inegal|degress|decroiss|plus que|unequal|descending|weighted|more than",s))
    equal=not unequal and bool(re.search(r"equitable|(?:a )?egal|equal|evenly",s))
    share_values=[float(m[1].replace(",",".")) for m in shares]
    if 100 in share_values and (len(share_values)>1 or unequal or equal) and re.search(r"(?:total|fasse|somme|adds? up|make).*100\s*%",s):
        share_values.remove(100)
    if not share_values and not unequal and not equal:
        ordered=re.search(r"\b(\d{1,2})\s*(?:/|[-–]|et|and)\s*(\d{1,2})(?:\s*(?:/|[-–]|et|and)\s*(\d{1,2}))?\s*(?:pour|for|aux)",s)
        if ordered:share_values=[int(n) for n in ordered.groups() if n]
    if not tops and share_values:tops=list(range(1,len(share_values)+1))
    if not tops or not (share_values or equal or unequal):
        if tops or re.search(r"divis|split|repart|partag|distrib",s):
            raise ValueError("Précisez les places et leur répartition.")
        return patch or None
    if max(tops)>context.get("settings",{}).get("count",64) or min(tops)<1:
        raise ValueError("Élément introuvable.")
    if not share_values:
        n=len(tops)
        weights=([5,3,2] if n==3 else list(range(n,0,-1))) if unequal else [1]*n
        denom=sum(weights)
        units=[w*10000//denom for w in weights]
        for i in sorted(range(n),key=lambda i:-(weights[i]*10000%denom))[:10000-sum(units)]:units[i]+=1
        share_values=[v/100 for v in units]
    if len(tops)!=len(share_values) or any(v<=0 or v>100 for v in share_values):
        raise ValueError("Précisez les places et leur répartition.")
    awards=[{"target":"p"+str(i),"amount":v} for i,v in zip(tops,share_values)]
    if len(awards)==1 and share_values[0]<100:
        existing=context.get("awards",[])
        row={**awards[0],"kind":"Argent"}
        for i,a in enumerate(existing,1):
            if a["kind"]=="Argent" and a["target"]==row["target"]:row["number"]=i;break
        return {**patch,"awards":[row]}
    if sum(round(v*100) for v in share_values)!=10000:
        raise ValueError("La répartition doit totaliser 100 %.")
    return {**patch,"cashSplit":awards}

def series_command(s, context):
    bos=list(BO.finditer(s))
    stages=list(STAGES.finditer(s))
    if not bos or (not stages and not re.search(r"\b(?:contre|versus|vs|between|entre)\b",s)): return None
    teams=[n for n in context.get("teams",[]) if re.search(r"(?<!\w)"+re.escape(fold(n))+r"(?!\w)",s)]
    named=bool(re.search(r"\b(?:contre|versus|vs|between|entre)\b",s))
    if named and len(teams)!=2: raise ValueError("Rencontre introuvable.")
    if not stages: return {"series":[{"stage":"match","teams":teams,"bo":int(bos[0][1])}]}
    specs=[]
    for i,stage in enumerate(stages):
        # A trailing BO can qualify several adjoining rounds. Repeated BOs bind
        # to their own clauses, in both "semis BO3" and "BO3 for the semis".
        candidates=[m for m in bos if m.start()>=stage.end()]
        if bos[0].start()<stages[0].start(): picked=next((m for m in reversed(bos) if m.end()<=stage.start()),bos[0])
        else: picked=candidates[0] if candidates else bos[-1]
        spec={"stage":stage.lastgroup,"bo":int(picked[1])}
        clause=s[(0 if i==0 else stages[i-1].end()):stages[i+1].start() if i+1<len(stages) else len(s)]
        if "lower bracket" in clause:spec["lane"]="lower"
        elif "upper bracket" in clause:spec["lane"]="upper"
        if named:spec["teams"]=teams
        specs.append(spec)
    return {"series":specs}

WEEKDAYS=("lundi monday","mardi tuesday","mercredi wednesday","jeudi thursday","vendredi friday","samedi saturday","dimanche sunday")
MONTHS=("janvier january","fevrier february","mars march","avril april","mai may","juin june","juillet july","aout august","septembre september","octobre october","novembre november","decembre december")
def spoken_date(s,ctx):
    today=date.fromisoformat(ctx.get("today") or date.today().isoformat())
    iso=re.search(r"\b\d{4}-\d{2}-\d{2}\b",s)
    if iso:return date.fromisoformat(iso[0]).isoformat()
    for i,forms in enumerate(MONTHS,1):
        m=re.search(r"\b(\d{1,2})(?:er|st|nd|rd|th)? (?:of )?(?:"+forms.replace(" ","|")+r")(?: (\d{4}))?\b",s) or re.search(r"\b(?:"+forms.replace(" ","|")+r") (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?\b",s)
        if m:
            d=date(int(m[2] or today.year),i,int(m[1]))
            if not m[2] and d<today:d=d.replace(year=d.year+1)
            return d.isoformat()
    if "demain" in s or "tomorrow" in s:return (today+timedelta(days=1)).isoformat()
    if "aujourd'hui" in s or "today" in s:return today.isoformat()
    for i,forms in enumerate(WEEKDAYS):
        if re.search(r"\b(?:"+forms.replace(" ","|")+r")\b",s):
            return (today+timedelta(days=(i-today.weekday())%7)).isoformat()
    return None

def clocks(s):
    out=[]
    for m in re.finditer(r"\b(\d{1,2})(?:\s*(?:h(?:eures?)?|:|hours?)\s*(\d{2})?\s*(am|pm)?|\s*(am|pm))\b",s):
        h=int(m[1]); minute=int(m[2] or 0);period=m[3] or m[4]
        if period:h=h%12+(12 if period=="pm" else 0)
        if h>23 or minute>59: raise ValueError("Dates ou horaires invalides.")
        out.append(f"{h:02}:{minute:02}")
    return out

def planning_command(s,ctx):
    minutes=re.search(r"\b(\d+)\s*(?:min(?:utes?)?)\b",s)
    if re.search(r"\b(?:pause|break|intermission|intro(?:duction)?)\b",s):
        if not minutes:return None
        day=spoken_date(s,ctx);times=clocks(s)
        entry={"label":"Pause technique" if "techni" in s else "Introduction" if "intro" in s else "Pause","minutes":int(minutes[1])}
        if times:
            days=ctx.get("days",[])
            day=day or (days[0]["date"] if len(days)==1 else None)
            if not day:raise ValueError("Précisez la journée de la pause.")
            entry.update(date=day,at=times[0],after=0)
        else:
            ordinals={"premier":1,"deuxieme":2,"troisieme":3,"first":1,"second":2,"third":3}
            after=re.search(r"(?:apres|after) (?:le |la |the )?(?:match(?: number| numero| n°)? )?(\d+|premier|deuxieme|troisieme|first|second|third)",s)
            if day or not after and entry["label"]!="Introduction": return None
            entry["after"]=(int(after[1]) if after[1].isdigit() else ordinals[after[1]]) if after else 0
        patch={"breaks":[entry]}
        if day and times and not any(d["date"]==day for d in ctx.get("days",[])):
            template=next(iter(ctx.get("days",[])),{"from":"09:00","to":"18:00"})
            start=int(times[0][:2])*60+int(times[0][3:]);end=start+entry["minutes"]
            if end>=1440:raise ValueError("Dates ou horaires invalides.")
            patch["days"]=[{"date":day,"from":min(template["from"],times[0]),"to":max(template["to"],f"{end//60:02}:{end%60:02}")}]
        return patch
    if re.search(r"\b(?:journee|day|planning|schedule)\b",s):
        day=spoken_date(s,ctx); times=clocks(s)
        if day and len(times)==2:
            entry={"date":day,"from":times[0],"to":times[1]}
            for i,old in enumerate(ctx.get("days",[]),1):
                if old["date"]==day:entry["number"]=i;break
            return {"days":[entry]}
    if minutes and re.search(r"\b(?:par|per|chaque|each|manche|round|game)\b",s):
        return {"settings":{"minutes":int(minutes[1])}}
    return None

def library_command(text,context):
    s=fold(text).strip().rstrip(".!?")
    m=re.match(r"^(?:(?:peux-tu|please|can you) )?(dupliqu(?:e|er)|duplicat(?:e)|copie|copy|export(?:e|er)?)\b\s*(.*)",s)
    if not m:return None
    # Match the user's stored names without relying on a generated catalog index.
    rest=m[2]; duplicate=not m[1].startswith("export")
    dest=re.search(r"(?:et (?:renomme(?:-le)?|appelle(?:-le)?)|and (?:rename|name)(?: it)?|sous le nom(?: de)?|\bas)\s+(.+)$",rest)
    query=rest[:dest.start()] if dest else rest
    matches=[n for n in context.get("tournaments",[]) if re.search(r"(?<!\w)"+re.escape(fold(n))+r"(?!\w)",query)]
    if len(matches)>1:raise ValueError("Indiquez un nom de tournoi unique.")
    if not matches and not re.fullmatch(r"(?:(?:le|ce|the|this|current|tournoi|tournament|actuel|en|format|au|as|to|json|pdf|csv|planning|in|it|le|du)\b[\s-]*)*",query.strip()):
        raise ValueError("Indiquez un nom de tournoi unique.")
    target=matches[0] if matches else True
    if duplicate:
        patch={"duplicate":target}
        if dest:patch["settings"]={"name":text.strip().rstrip(".!?")[m.start(2)+dest.start(1):].strip(' «»"')}
        return patch
    ext=re.findall(r"\b(json|csv|pdf)\b",query)
    if len(ext)!=1:raise ValueError("Choisissez JSON, CSV ou PDF.")
    return {"export":{"name":target,"type":ext[0]}}

def fast_command(text,context):
    s=numbers(text).strip().rstrip(".!?")
    if re.search(r"\b(?:ne pas|pas de|don't|do not|instead of|au lieu de|supprime|retire|remove|delete)\b",s):return None
    library=library_command(text,context)
    if library:return library
    for handler in (series_command,cash_command,planning_command):
        result=handler(s,context)
        if result:return result
    fmt="double" if re.search(r"double[ -]elimin",s) else "single" if re.search(r"(?:simple|single)[ -]elimin|elimination simple",s) else None
    reset=bool(re.search(r"\breset\b",s))
    lower=bool(re.search(r"\blower[ -]bracket\b|\brepechage\b",s))
    if (fmt or reset or lower) and not re.search(r"\b(?:create|creer?|bo\d+|tournoi nomme)\b|\d[vsl]|valorant|rocket league",s):
        opts={}
        if fmt:opts["format"]=fmt
        if reset:opts["reset"]=True
        return {**({"settings":opts} if opts else {}),**({"needsDouble":True} if reset or lower else {})}
    return None

def item_command(text):
    m=re.search(r"\b(physique|physical|numérique|numerique|digital|digitale?)\b",text,re.I)
    if not m:return None
    kind="Physique" if fold(m[1]) in ("physique","physical") else "Numérique"
    s=numbers(text)
    ranks=[int(n) for n in TOP.findall(s)] or [v for k,v in RANKS.items() if re.search(r"\b"+k+r"\b",s)]
    if len(set(ranks))!=1:return None
    quoted=re.search(r'[«"]\s*([^»"]+)\s*[»"]',text)
    if quoted: label=quoted[1]
    else:
        suffix=text[m.end():].strip(" :,-")
        suffix=re.sub(r"^(?:(?:item|objet|lot|récompense|reward|prize)|(?:appelé[e]?|nommé[e]?|named|called))\s+","",suffix,flags=re.I)
        label=re.split(r"\s+(?:pour|au|aux|for|to)\s+(?:le |la |the )?(?:top|premi|deuxi|troisi|first|second|third)",suffix,flags=re.I)[0].strip(' .,:;!?')
        if not label or re.match(r"^(?:pour|au|aux|for|to|et|and)\b",label,re.I):return None
    return {"awards":[{"kind":kind,"target":"p"+str(ranks[0]),"amount":0,"label":label.strip()}]}

def utterances(text):
    """Split only at new imperatives (or a sentence break), never at a list of ranks or rounds."""
    if re.match(r"^(?:dupliqu|duplicate|copy)",text.strip(),re.I) and re.search(r"(?:renomme|rename|name it)",text,re.I) and not re.search(r"[,;]",text):return [text]
    return [s.strip(" ,.;") for s in re.split(
        r"[;]|(?<=[.!?])\s+(?=[A-ZÀ-Ü])|\s*(?:,\s*|\s+(?:(?:et\s+)?(?:puis|ensuite)|et|and then|then|and)\s+)(?=(?:ensuite\s+)?(?:ajout|mets\b|met\b|passe\b|fais\b|configur|répart|partag|dupliqu|export|set\b|add\b|split\b|change\b|create\b|renomme|rename|prévoi))",
        text,flags=re.I) if s.strip(" ,.;")]
