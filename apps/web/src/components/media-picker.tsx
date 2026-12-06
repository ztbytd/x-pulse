'use client';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { ImagePlus, Upload, Trash2, ChevronLeft, ChevronRight, LoaderCircle, Info } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { appPath } from '../lib/paths';
import type { MediaAsset } from '../lib/types';
export function MediaPicker({ assets, onChange, disabled = false, onBusyChange }: {
    assets: MediaAsset[];
    onChange: (value: MediaAsset[]) => void;
    disabled?: boolean;
    onBusyChange: (busy: boolean) => void;
}) {
    const input = useRef<HTMLInputElement>(null), current = useRef(assets), pending = useRef(0), altValues = useRef<Record<string, string>>({}),timers=useRef<Record<string,ReturnType<typeof setTimeout>>>({});
    const [busy, setBusy] = useState(false), [dragging, setDragging] = useState(false), [errors, setErrors] = useState<string[]>([]), [alts, setAlts] = useState<Record<string, string>>({});
    function reportBusy() { const dirty = current.current.some(asset => altValues.current[asset.id] !== undefined && altValues.current[asset.id] !== asset.alt); setBusy(pending.current > 0); onBusyChange(pending.current > 0 || dirty); }
    useEffect(() => { current.current = assets; reportBusy(); }, [assets]);
    useEffect(()=>()=>{Object.values(timers.current).forEach(clearTimeout);},[]);
    const commit = (value: MediaAsset[]) => { current.current = value; onChange(value); reportBusy(); };
    function changeBusy(delta: number) { pending.current += delta; reportBusy(); }
    async function upload(files: FileList | File[]) { if (disabled || pending.current>0)
        return; setErrors([]); changeBusy(1); try {
        for (const file of Array.from(files)) {
            if (current.current.length >= 4) {
                setErrors(previous => [...previous, '每条帖子最多附带四张图片。']);
                break;
            }
            if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
                setErrors(previous => [...previous, `${file.name}：仅支持 JPG、PNG、WEBP。`]);
                continue;
            }
            if (file.size === 0 || file.size > 5 * 1024 * 1024) {
                setErrors(previous => [...previous, `${file.name}：单张图片需为非空文件，且不超过 5 MB。`]);
                continue;
            }
            try {
                const form = new FormData();
                form.set('file', file);
                const result = await api<{
                    media: MediaAsset;
                }>('/media/upload', { method: 'POST', body: form });
                commit([...current.current, result.media]);
            }
            catch (error) {
                setErrors(previous => [...previous, `${file.name}：${errorMessage(error)}`]);
            }
        }
    }
    finally {
        changeBusy(-1);
        if (input.current)
            input.current.value = '';
    } }
    async function remove(asset: MediaAsset) { if (disabled || busy)
        return; commit(current.current.filter(item => item.id !== asset.id)); try {
        await api(`/media/${asset.id}`, { method: 'DELETE' });
    }
    catch (error) {
        if (error instanceof ApiError && error.code === 'MEDIA_IN_USE')
            setErrors(previous => [...previous, '图片仍被已有草稿或任务引用，已从当前编辑中移除。']);
        else if (!(error instanceof ApiError && error.status === 404))
            setErrors(previous => [...previous, errorMessage(error)]);
    } }
    async function saveAlt(asset: MediaAsset) { if (pending.current > 0)
        return; if(timers.current[asset.id]){clearTimeout(timers.current[asset.id]);delete timers.current[asset.id];} const alt = altValues.current[asset.id] ?? asset.alt; if (alt === asset.alt)
        return; changeBusy(1); try {
        const result = await api<{
            media: MediaAsset;
        }>(`/media/${asset.id}`, { method: 'PUT', body: JSON.stringify({ alt }) });
        commit(current.current.map(item => item.id === asset.id ? result.media : item));
        setErrors([]);
    }
    catch (error) {
        setErrors(previous => [...previous, errorMessage(error)]);
    }
    finally {
        changeBusy(-1);
    } }
    function queueAlt(id:string){if(timers.current[id])clearTimeout(timers.current[id]);timers.current[id]=setTimeout(()=>{delete timers.current[id];const asset=current.current.find(item=>item.id===id);if(!asset)return;if(pending.current>0){queueAlt(id);return;}void saveAlt(asset);},400);}
    function reorder(index: number, direction: number) { const next = [...current.current], target = index + direction; if (target < 0 || target >= next.length)
        return; [next[index], next[target]] = [next[target]!, next[index]!]; commit(next); }
    function drop(event: DragEvent) { event.preventDefault(); setDragging(false); if (event.dataTransfer.files.length)
        void upload(event.dataTransfer.files); }
    return <section className="media-picker"><div className="media-heading"><span><ImagePlus size={17}/>添加图片</span><span>{assets.length} / 4</span></div><input ref={input} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => { if (event.target.files)
        void upload(event.target.files); }} aria-label="选择帖子图片" disabled={disabled || busy || assets.length >= 4}/><button type="button" className={`media-dropzone ${dragging ? 'dragging' : ''}`} onClick={() => input.current?.click()} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop} disabled={disabled || busy || assets.length >= 4}>{busy ? <LoaderCircle size={23} className="spin"/> : <Upload size={23}/>}<strong>{busy ? '正在保存图片…' : assets.length >= 4 ? '已选择四张图片' : '拖放图片到这里，或点击选择'}</strong><span>JPG / PNG / WEBP · 每张最多 5 MB</span></button>{assets.length > 0 && <div className="media-attachments">{assets.map((asset, index) => <div className="media-attachment" key={asset.id}><img src={appPath(`/api/backend/v1/media/${asset.id}/content`)} alt={asset.alt || `第 ${index + 1} 张附件`}/><div className="media-attachment-controls"><span>图片 {index + 1}</span><button className="icon-button" aria-label={`图片${index + 1}前移`} disabled={disabled || busy || index === 0} onClick={() => reorder(index, -1)}><ChevronLeft size={15}/></button><button className="icon-button" aria-label={`图片${index + 1}后移`} disabled={disabled || busy || index === assets.length - 1} onClick={() => reorder(index, 1)}><ChevronRight size={15}/></button><button className="icon-button" aria-label={`移除图片${index + 1}`} disabled={disabled || busy} onClick={() => void remove(asset)}><Trash2 size={15}/></button></div><label><span>替代文本（ALT）</span><textarea aria-label={`图片${index + 1}替代文本`} value={alts[asset.id] ?? asset.alt} onChange={event => { const next = { ...altValues.current, [asset.id]: event.target.value }; altValues.current = next; setAlts(next); reportBusy(); queueAlt(asset.id); }} onBlur={() => void saveAlt(asset)} maxLength={1000} rows={2} disabled={disabled} placeholder="描述图片中的主要内容"/></label>{alts[asset.id] !== undefined && alts[asset.id] !== asset.alt && <button type="button" className="button button-secondary button-small media-alt-save" onClick={() => void saveAlt(asset)} disabled={disabled || busy}>保存 ALT</button>}</div>)}</div>}{errors.length > 0 && <div className="media-errors" role="status"><Info size={15}/><ul>{errors.map((error, index) => <li key={index}>{error}</li>)}</ul></div>}</section>;
}
