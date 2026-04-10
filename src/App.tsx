import { useState, useCallback, useEffect, useRef } from 'react';
import { 
  FolderOpen, 
  Search, 
  Download, 
  AlertTriangle, 
  CheckCircle2, 
  HelpCircle,
  X,
  RefreshCw,
  ChevronRight,
  FileImage,
  Archive,
  Car,
  Layers,
  CheckCircle,
  Info
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import JSZip from 'jszip';
import Fuse from 'fuse.js';
import { cn } from './lib/utils';
import { CarFile, MatchResult } from './types';
import { parseCarRequests, parseCarRequestsLocally } from './services/geminiService';

export default function App() {
  const [folderHandle, setFolderHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [availableFiles, setAvailableFiles] = useState<CarFile[]>([]);
  const [inputText, setInputText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [results, setResults] = useState<MatchResult[]>([]);
  const [isGeneratingZip, setIsGeneratingZip] = useState(false);
  const [fileUrls, setFileUrls] = useState<Map<string, string>>(new Map());

  // Create object URLs for preview images when results change
  useEffect(() => {
    const createUrls = async () => {
      const filesToLoad = new Set<CarFile>();
      for (const res of results) {
        if (res.selectedFile) filesToLoad.add(res.selectedFile);
        res.matches.forEach(m => filesToLoad.add(m));
      }
      const newUrls = new Map<string, string>();
      for (const carFile of filesToLoad) {
        try {
          const file = await carFile.handle.getFile();
          const url = URL.createObjectURL(file);
          newUrls.set(carFile.name, url);
        } catch (_) {}
      }
      setFileUrls(prev => {
        const merged = new Map([...prev, ...newUrls]);
        return merged;
      });
    };
    if (results.length > 0) createUrls();
  }, [results]);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => { fileUrls.forEach(url => URL.revokeObjectURL(url)); };
  }, []);

  // Live preview: parse text with local parser as user types (debounced 600ms)
  const [previewCars, setPreviewCars] = useState<{ brand: string; model: string }[]>([]);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!inputText.trim()) { setPreviewCars([]); return; }
    debounceRef.current = setTimeout(() => {
      const parsed = parseCarRequestsLocally(inputText);
      setPreviewCars(parsed.filter(c => c.brand && c.model).map(c => ({ brand: c.brand, model: c.model })));
    }, 600);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [inputText]);

  const scanFolder = useCallback(async (handle: any) => {
    const files: CarFile[] = [];
    try {
      for await (const entry of handle.values()) {
        if (entry.kind === 'file' && entry.name.toLowerCase().endsWith('.png')) {
          files.push({
            name: entry.name,
            handle: entry as FileSystemFileHandle,
          });
        }
      }
      setAvailableFiles(files);
    } catch (error) {
      console.error('Error scanning folder:', error);
    }
  }, []);

  const handleSelectFolder = async () => {
    try {
      const handle = await (window as any).showDirectoryPicker();
      setFolderHandle(handle);
      await scanFolder(handle);
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        console.error('Folder selection error:', error);
      }
    }
  };

  const performMatching = useCallback(async () => {
    if (!inputText.trim()) return;
    
    setIsParsing(true);
    const requests = await parseCarRequests(inputText);
    
    const fuse = new Fuse(availableFiles, {
      keys: ['name'],
      threshold: 0.4,
      includeScore: true,
    });

    const newResults: MatchResult[] = requests.map(req => {
      const brand = req.brand.toLowerCase();
      const model = req.model.toLowerCase();
      
      const brandModelMatches = availableFiles.filter(f => {
        const name = f.name.toLowerCase();
        return name.includes(brand) && name.includes(model);
      });

      if (brandModelMatches.length === 1) {
        return {
          requestId: req.id,
          request: req,
          matches: brandModelMatches,
          selectedFile: brandModelMatches[0],
          status: 'matched'
        };
      }

      if (brandModelMatches.length > 1) {
        return {
          requestId: req.id,
          request: req,
          matches: brandModelMatches,
          status: 'ambiguous'
        };
      }

      const searchTerms = `${req.brand} ${req.model}`;
      const fuzzyMatches = fuse.search(searchTerms).map(res => res.item);
      
      if (fuzzyMatches.length === 0) {
        return {
          requestId: req.id,
          request: req,
          matches: [],
          status: 'missing'
        };
      }

      if (fuzzyMatches.length === 1) {
        return {
          requestId: req.id,
          request: req,
          matches: fuzzyMatches,
          selectedFile: fuzzyMatches[0],
          status: 'matched'
        };
      }

      return {
        requestId: req.id,
        request: req,
        matches: fuzzyMatches,
        status: 'ambiguous'
      };
    });

    setResults(newResults);
    setIsParsing(false);
  }, [inputText, availableFiles]);

  const handleSelectFile = (requestId: string, file: CarFile) => {
    setResults(prev => prev.map(res => 
      res.requestId === requestId 
        ? { ...res, selectedFile: file, status: 'matched' as const } 
        : res
    ));
  };

  const generateZip = async () => {
    setIsGeneratingZip(true);
    const zip = new JSZip();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').split('T')[0];
    const zipName = `Offerte_Auto_${timestamp}.zip`;

    const summary: string[] = ["RIEPILOGO OFFERTE AUTO\n", `Data: ${new Date().toLocaleString()}\n`, "-------------------\n"];

    try {
      for (const res of results) {
        if (res.selectedFile) {
          const file = await res.selectedFile.handle.getFile();
          zip.file(res.selectedFile.name, file);
          summary.push(`[✓] ${res.request.brand} ${res.request.model} -> ${res.selectedFile.name}`);
        } else {
          summary.push(`[✗] ${res.request.brand} ${res.request.model} -> NON TROVATO`);
        }
      }

      zip.file("riepilogo.txt", summary.join("\n"));
      
      const content = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(content);
      const link = document.createElement("a");
      link.href = url;
      link.download = zipName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (error) {
      console.error("Error generating ZIP:", error);
    } finally {
      setIsGeneratingZip(false);
    }
  };

  const matchedCount = results.filter(r => r.status === 'matched').length;
  const ambiguousCount = results.filter(r => r.status === 'ambiguous').length;
  const missingCount = results.filter(r => r.status === 'missing').length;

  return (
    <div className="min-h-screen flex flex-col bg-[#f8fafc] text-[#0f172a] font-sans">
      {/* Navigation */}
      <nav className="sticky top-0 z-50 glass-panel border-b border-slate-200 px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-indigo-600 rounded-xl flex items-center justify-center text-white shadow-lg shadow-indigo-200">
              <Car className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display font-bold text-xl tracking-tight leading-none">AutoOffer</h1>
              <p className="text-[10px] text-slate-500 font-medium uppercase tracking-widest mt-1">Selector Pro</p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button 
              onClick={handleSelectFolder}
              className={cn(
                "flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all",
                folderHandle 
                  ? "bg-slate-100 text-slate-700 hover:bg-slate-200" 
                  : "bg-indigo-50 text-indigo-600 hover:bg-indigo-100 border border-indigo-100"
              )}
            >
              <FolderOpen className="w-4 h-4" />
              {folderHandle ? (folderHandle as any).name : 'Seleziona Cartella'}
            </button>
            {folderHandle && (
              <div className="h-8 w-px bg-slate-200 mx-2" />
            )}
            {folderHandle && (
              <div className="flex flex-col items-end">
                <span className="text-xs font-bold text-slate-900">{availableFiles.length}</span>
                <span className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">File PNG</span>
              </div>
            )}
          </div>
        </div>
      </nav>

      <main className="flex-1 max-w-7xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-8 p-6 lg:p-8">
        {/* Left Column: Input & Controls */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white rounded-2xl p-6 card-shadow border border-slate-100 flex flex-col gap-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-indigo-600" />
                <h2 className="font-display font-bold text-lg">Richiesta Cliente</h2>
              </div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Input Testo</span>
            </div>

            <div className="relative">
              <textarea
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={"Incolla qui l'elenco delle auto richieste dal cliente...\n\nEsempi supportati:\n• FIAT 500 1.0 Hybrid\n• Alfa Romeo Giulia 2.2 Diesel\n• BMW Serie 3 320d"}
                className="w-full min-h-[280px] p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all resize-none custom-scrollbar"
              />
              {inputText.trim() && (
                <button
                  onClick={() => setInputText('')}
                  className="absolute top-2 right-2 p-1 text-slate-300 hover:text-slate-500 hover:bg-slate-100 rounded-md transition-all"
                  title="Cancella testo"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {previewCars.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-3 bg-indigo-50 border border-indigo-100 rounded-xl"
              >
                <p className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest mb-2">
                  {previewCars.length} auto rilevate
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {previewCars.map((car, i) => (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-indigo-200 rounded-lg text-xs font-bold text-indigo-700 shadow-sm"
                    >
                      <Car className="w-3 h-3 text-indigo-400" />
                      {car.brand} {car.model}
                    </span>
                  ))}
                </div>
              </motion.div>
            )}

            <button
              onClick={performMatching}
              disabled={!inputText.trim() || !folderHandle || isParsing}
              className="btn-primary w-full py-4 rounded-xl flex items-center justify-center gap-3 font-bold text-base disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none disabled:shadow-none"
            >
              {isParsing ? (
                <RefreshCw className="w-5 h-5 animate-spin" />
              ) : (
                <Search className="w-5 h-5" />
              )}
              Analizza e Cerca Offerte
            </button>

            {!folderHandle && (
              <div className="flex items-center gap-2 justify-center text-amber-600 bg-amber-50 p-3 rounded-lg border border-amber-100">
                <Info className="w-4 h-4" />
                <p className="text-xs font-medium">Seleziona prima la cartella dei file PNG</p>
              </div>
            )}
          </motion.div>

          {results.length > 0 && (
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="bg-indigo-900 rounded-2xl p-6 text-white shadow-xl shadow-indigo-200"
            >
              <div className="flex items-center justify-between mb-6">
                <h3 className="font-display font-bold text-lg">Pronto per l'Export</h3>
                <Download className="w-5 h-5 opacity-50" />
              </div>
              
              <div className="grid grid-cols-3 gap-4 mb-6">
                <div className="bg-white/10 rounded-xl p-3 border border-white/10">
                  <p className="text-[10px] font-bold text-indigo-200 uppercase mb-1">Trovati</p>
                  <p className="text-2xl font-display font-bold">{matchedCount}</p>
                </div>
                <div className="bg-white/10 rounded-xl p-3 border border-white/10">
                  <p className="text-[10px] font-bold text-amber-200 uppercase mb-1">Ambigui</p>
                  <p className="text-2xl font-display font-bold">{ambiguousCount}</p>
                </div>
                <div className="bg-white/10 rounded-xl p-3 border border-white/10">
                  <p className="text-[10px] font-bold text-red-200 uppercase mb-1">Mancanti</p>
                  <p className="text-2xl font-display font-bold">{missingCount}</p>
                </div>
              </div>

              <button
                onClick={generateZip}
                disabled={matchedCount === 0 || isGeneratingZip}
                className="w-full py-4 bg-white text-indigo-900 rounded-xl font-bold hover:bg-indigo-50 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isGeneratingZip ? (
                  <RefreshCw className="w-5 h-5 animate-spin" />
                ) : (
                  <Archive className="w-5 h-5" />
                )}
                Scarica Archivio ZIP
              </button>
            </motion.div>
          )}
        </div>

        {/* Right Column: Results List */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          <div className="flex items-center justify-between px-2">
            <h2 className="font-display font-bold text-lg text-slate-800">Risultati Elaborazione</h2>
            {results.length > 0 && (
              <button 
                onClick={() => setResults([])}
                className="text-xs font-bold text-slate-400 hover:text-red-500 transition-colors flex items-center gap-1"
              >
                <X className="w-3 h-3" /> Pulisci
              </button>
            )}
          </div>

          <div className="flex-1 space-y-4 custom-scrollbar overflow-y-auto pr-2 pb-8">
            <AnimatePresence mode="popLayout">
              {results.length === 0 ? (
                <motion.div 
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="h-[500px] flex flex-col items-center justify-center text-slate-400 bg-slate-50 rounded-3xl border-2 border-dashed border-slate-200"
                >
                  <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-4">
                    <Search className="w-8 h-8" />
                  </div>
                  <p className="font-medium">Inizia analizzando una richiesta</p>
                  <p className="text-xs opacity-60 mt-1 text-center max-w-[200px]">I risultati della ricerca appariranno in questa sezione</p>
                </motion.div>
              ) : (
                results.map((res, idx) => (
                  <motion.div
                    key={res.requestId}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: idx * 0.05 }}
                    className={cn(
                      "group relative bg-white rounded-2xl p-5 border transition-all card-shadow",
                      res.status === 'matched' ? "border-slate-100" : 
                      res.status === 'ambiguous' ? "border-amber-200 bg-amber-50/30" : 
                      "border-red-100 bg-red-50/30"
                    )}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span className={cn(
                            "px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider",
                            res.status === 'matched' ? "bg-green-100 text-green-700" : 
                            res.status === 'ambiguous' ? "bg-amber-100 text-amber-700" : 
                            "bg-red-100 text-red-700"
                          )}>
                            {res.status === 'matched' ? 'Trovato' : res.status === 'ambiguous' ? 'Ambiguo' : 'Mancante'}
                          </span>
                          <h3 className="font-display font-bold text-slate-900 uppercase tracking-tight">
                            {res.request.brand} {res.request.model}
                          </h3>
                        </div>
                        <p className="text-xs text-slate-500 italic line-clamp-1">{res.request.originalText}</p>
                      </div>

                      <div className={cn(
                        "w-8 h-8 rounded-full flex items-center justify-center",
                        res.status === 'matched' ? "bg-green-50 text-green-600" : 
                        res.status === 'ambiguous' ? "bg-amber-50 text-amber-600" : 
                        "bg-red-50 text-red-600"
                      )}>
                        {res.status === 'matched' ? <CheckCircle className="w-5 h-5" /> : 
                         res.status === 'ambiguous' ? <HelpCircle className="w-5 h-5" /> : 
                         <AlertTriangle className="w-5 h-5" />}
                      </div>
                    </div>

                    {res.status === 'matched' && res.selectedFile && (
                      <motion.div 
                        initial={{ opacity: 0, y: 5 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="mt-4 flex items-center gap-3 p-3 bg-slate-50 rounded-xl border border-slate-100 group-hover:border-indigo-200 transition-colors"
                      >
                        <div className="w-16 h-16 bg-white rounded-xl flex items-center justify-center shadow-sm overflow-hidden border border-slate-100 flex-shrink-0">
                          {fileUrls.get(res.selectedFile.name) ? (
                            <img
                              src={fileUrls.get(res.selectedFile.name)}
                              alt={res.selectedFile.name}
                              className="w-full h-full object-contain p-1"
                            />
                          ) : (
                            <FileImage className="w-6 h-6 text-indigo-400" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold text-slate-700 truncate">{res.selectedFile.name}</p>
                          <p className="text-[10px] text-slate-400 font-medium">File PNG selezionato</p>
                        </div>
                        <button 
                          onClick={() => setResults(prev => prev.map(r => r.requestId === res.requestId ? { ...r, selectedFile: undefined, status: 'ambiguous' } : r))}
                          className="p-2 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </motion.div>
                    )}

                    {res.status === 'ambiguous' && (
                      <div className="mt-4 space-y-2">
                        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-1">Seleziona il file corretto:</p>
                        <div className="grid grid-cols-1 gap-1.5">
                          {res.matches.map((match) => (
                            <button
                              key={match.name}
                              onClick={() => handleSelectFile(res.requestId, match)}
                              className="flex items-center gap-3 p-3 bg-white border border-slate-200 hover:border-indigo-500 hover:ring-2 hover:ring-indigo-500/10 rounded-xl text-xs font-semibold text-slate-700 text-left transition-all group/item"
                            >
                              <div className="w-14 h-14 bg-slate-50 rounded-lg flex items-center justify-center group-hover/item:bg-indigo-50 transition-colors overflow-hidden flex-shrink-0 border border-slate-100">
                                {fileUrls.get(match.name) ? (
                                  <img
                                    src={fileUrls.get(match.name)}
                                    alt={match.name}
                                    className="w-full h-full object-contain p-1"
                                  />
                                ) : (
                                  <ChevronRight className="w-3 h-3 text-slate-400 group-hover/item:text-indigo-500" />
                                )}
                              </div>
                              <span className="truncate">{match.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {res.status === 'missing' && (
                      <div className="mt-4 flex items-center gap-2 p-3 bg-red-50/50 text-red-600 rounded-xl border border-red-100">
                        <AlertTriangle className="w-4 h-4" />
                        <p className="text-[10px] font-bold uppercase tracking-tight">Nessun file trovato per questa offerta</p>
                      </div>
                    )}
                  </motion.div>
                ))
              )}
            </AnimatePresence>
          </div>
        </div>
      </main>
    </div>
  );
}
