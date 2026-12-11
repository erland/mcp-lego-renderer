"""Conservative presentation-only equivalence of validated subassembly sequences."""
from collections import defaultdict

def group_subassemblies(events):
    """Return original-order representative events, group totals and mount IDs.

    Identity is exact, including ordered local refs, additions, prescribed views,
    model name and recursive child instruction identities. Instance paths are
    used only to map each original installation; no source or Event mutation.
    """
    sequences=defaultdict(list)
    for event in events:
        sequences[event.instance].append(event)
    # Map every local addition to its direct child, using the parser's same
    # one-based placement ordinal (including ordinary physical parts).
    children={}
    for path,steps in sequences.items():
        ordinal=0
        for event in steps:
            mounts=[]
            for addition in event.added:
                ordinal+=1
                child=path+(ordinal,)
                mounts.append(child if child in sequences else None)
            children[path,event.number]=tuple(mounts)

    # Intern child identities bottom-up instead of copying recursive tuples.
    # Work bounded by preflight's event/snapshot limits; equality is exact,
    # not a digest comparison or tolerance-based geometry match.
    intern={}
    identity={}
    for path in sorted(sequences,key=len,reverse=True):
        if not path:
            continue
        signature=tuple((e.model,e.number,e.added,e.cumulative,e.view,e.explicit_view,
                         tuple(identity[c] if c is not None else None
                               for c in children[path,e.number]))
                        for e in sequences[path])
        identity[path]=intern.setdefault(signature,len(intern)+1)

    # Preserve the first original instance ID as the human-visible reference.
    ids={path:i for i,path in enumerate((p for p in sequences if p),1)}
    first={}
    representative={}
    totals=defaultdict(int)
    for path in ids:
        rep=first.setdefault(identity[path],path)
        representative[path]=rep
        totals[ids[rep]]+=1
    group_ids={p:ids[r] for p,r in representative.items()}
    shown=tuple(e for e in events if not e.instance or representative[e.instance]==e.instance)
    mounts={k:tuple(group_ids[c] if c is not None else None for c in v)
            for k,v in children.items()}
    return shown,group_ids,dict(totals),mounts
