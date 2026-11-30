// Fixed Photoshop-side operations, embedded into the native host executable.
// This file is ES3-compatible ExtendScript; no browser-provided script is evaluated.
function XuntuPs(command) {
    var stage="dispatch";
    function json(v,path) {
        if(typeof v === "undefined")throw Error("PS 未返回必需字段："+String(path||"root"));
        if (v === null) return "null";
        if (typeof v === "number" || typeof v === "boolean") return String(v);
        if (typeof v === "string") return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\u0000-\u001f]/g, function(c) { return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4); }) + '"';
        var entries = [], key;
        for (key in v) if (v.hasOwnProperty(key)) entries.push(json(key) + ":" + json(v[key],key));
        return "{" + entries.join(",") + "}";
    }
    function descriptor(layer) { var r = new ActionReference(); r.putIdentifier(stringIDToTypeID("layer"), layer.id); return executeActionGet(r); }
    function documentId() { var r=new ActionReference();r.putProperty(charIDToTypeID("Prpr"),stringIDToTypeID("documentID"));r.putEnumerated(charIDToTypeID("Dcmn"),charIDToTypeID("Ordn"),charIDToTypeID("Trgt"));return executeActionGet(r).getInteger(stringIDToTypeID("documentID")); }
    function isBoard(layer) { if (!layer || layer.typename !== "LayerSet") return false; try { return descriptor(layer).hasKey(stringIDToTypeID("artboard")); } catch (_) { return false; } }
    function findLayer(parent, id) { for (var i = 0; i < parent.layers.length; i++) { var l = parent.layers[i]; if (l.id === id) return l; if (l.typename === "LayerSet") { var child = findLayer(l, id); if (child) return child; } } return null; }
    function hasBoards(parent) { for (var i = 0; i < parent.layers.length; i++) { var l = parent.layers[i]; if (isBoard(l) || (l.typename === "LayerSet" && hasBoards(l))) return true; } return false; }
    function number(d, key) { var id = stringIDToTypeID(key); try { return d.getUnitDoubleValue(id); } catch (_) { return d.getDouble(id); } }
    function boardRect(board) { var a = descriptor(board).getObjectValue(stringIDToTypeID("artboard")), r = a.getObjectValue(stringIDToTypeID("artboardRect")); return { left:number(r,"left"), top:number(r,"top"), right:number(r,"right"), bottom:number(r,"bottom") }; }
    function restoreBoard(board, rect) {
        var after = boardRect(board); if (Math.abs(after.left-rect.left)<.01 && Math.abs(after.top-rect.top)<.01 && Math.abs(after.right-rect.right)<.01 && Math.abs(after.bottom-rect.bottom)<.01) return;
        var d=new ActionDescriptor(),r=new ActionReference(),a=new ActionDescriptor(),b=new ActionDescriptor();r.putIdentifier(stringIDToTypeID("layer"),board.id);d.putReference(charIDToTypeID("null"),r);
        b.putDouble(stringIDToTypeID("left"),rect.left);b.putDouble(stringIDToTypeID("top"),rect.top);b.putDouble(stringIDToTypeID("right"),rect.right);b.putDouble(stringIDToTypeID("bottom"),rect.bottom);
        a.putObject(stringIDToTypeID("artboardRect"),stringIDToTypeID("classFloatRect"),b);d.putObject(stringIDToTypeID("artboard"),stringIDToTypeID("artboard"),a);executeAction(stringIDToTypeID("editArtboardEvent"),d,DialogModes.NO);
    }
    function bounds(layer) { var b=layer.bounds;return {left:b[0].as("px"),top:b[1].as("px"),right:b[2].as("px"),bottom:b[3].as("px")}; }
    function capture() {
        stage="capture-documents";
        if (!app.documents.length) throw Error("请先在 PS 打开目标 PSD，再选中画板或画板里的图层。");
        var doc=app.activeDocument, layer=doc.activeLayer, board=layer;
        stage="capture-board";
        while (board && board.typename !== "Document" && !isBoard(board)) board=board.parent;
        if (!board || board.typename === "Document") { board=null; if (hasBoards(doc)) throw Error("请先在 PS 选中目标画板，或画板里的任意图层。"); }
        if (board && board.allLocked) throw Error("目标画板已锁定，请先解锁后再导入。");
        stage="capture-result";
        var result={ok:true,documentId:documentId(),documentName:doc.name,boardId:board?board.id:0,boardName:board?board.name:"当前画布",version:app.version};stage="capture-serialize";return result;
    }
    function place() {
        var target=command.target,doc=null,originalActive=app.documents.length?app.activeDocument:null;
        var selectRef=new ActionReference();selectRef.putIdentifier(charIDToTypeID("Dcmn"),target.documentId);
        try{executeActionGet(selectRef);}catch(_){throw Error("下载时选定的 PSD 已关闭，此次未导入。请重新打开并重试。");}
        var selectDesc=new ActionDescriptor();selectDesc.putReference(charIDToTypeID("null"),selectRef);executeAction(charIDToTypeID("slct"),selectDesc,DialogModes.NO);doc=app.activeDocument;
        var board=target.boardId?findLayer(doc,target.boardId):null;
        if(target.boardId && (!board || !isBoard(board))) throw Error("原来选定的画板已删除或改变，请重新选择后重试。");
        if(!board && hasBoards(doc)) throw Error("目标文档的画板结构已改变，请重新选择后重试。");
        if(board && board.allLocked) throw Error("目标画板已锁定，请先解锁后重试。");
        var file=new File(command.file);if(!file.exists) throw Error("下载的原文件已不存在，请重新下载。");
        var oldUnits=app.preferences.rulerUnits,oldDialogs=app.displayDialogs,oldActive=originalActive,oldLayer=doc.activeLayer,placed=null,rect;
        try {
            app.preferences.rulerUnits=Units.PIXELS;app.displayDialogs=DialogModes.NO;app.activeDocument=doc;
            rect=board?boardRect(board):{left:0,top:0,right:doc.width.as("px"),bottom:doc.height.as("px")};
            if(rect.right<=rect.left || rect.bottom<=rect.top) throw Error("无法读取目标画板尺寸。");
            if(board)doc.activeLayer=board;
            var d=new ActionDescriptor();d.putPath(charIDToTypeID("null"),file);d.putBoolean(stringIDToTypeID("linked"),false);
            executeAction(charIDToTypeID("Plc "),d,DialogModes.NO);placed=doc.activeLayer;
            if(!placed || placed===oldLayer || placed===board) {placed=null;throw Error("PS 未能置入此文件。");}
            if(placed.kind!==LayerKind.SMARTOBJECT) throw Error("PS 没有生成智能对象，此次导入已撤回。");
            if(board && placed.parent!==board)placed.move(board,ElementPlacement.INSIDE);
            var b=bounds(placed),w=b.right-b.left,h=b.bottom-b.top;
            if(w<=0 || h<=0)throw Error("原素材没有可显示的内容。");
            var scale=Math.min((rect.right-rect.left)*.8/w,(rect.bottom-rect.top)*.8/h)*100;
            placed.resize(scale,scale,AnchorPosition.MIDDLECENTER);b=bounds(placed);
            placed.translate(UnitValue((rect.left+rect.right-b.left-b.right)/2,"px"),UnitValue((rect.top+rect.bottom-b.top-b.bottom)/2,"px"));
            if(board)restoreBoard(board,rect);
            placed.name=String(command.name||file.name);doc.activeLayer=placed;
            return {ok:true,documentName:doc.name,boardName:board?board.name:"当前画布",layerId:placed.id};
        } catch(e) {if(placed)try{placed.remove();}catch(_){}if(board&&rect)try{restoreBoard(board,rect);}catch(_){}try{doc.activeLayer=oldLayer;}catch(_){}try{app.activeDocument=oldActive;}catch(_){}throw e;}
        finally {app.preferences.rulerUnits=oldUnits;app.displayDialogs=oldDialogs;}
    }
    try { if(command.op==="capture"){var captured=capture();return json(captured);} if(command.op==="place"){var imported=place();return json(imported);}throw Error("不支持的 PS 操作"); }
    catch(e) { return json({ok:false,error:String(e.message||e)+"（"+String(command.op)+" / "+stage+"，脚本行 "+(e.line||"未知")+"）"}); }
}
