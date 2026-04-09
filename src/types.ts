export interface CarRequest {
  id: string;
  originalText: string;
  brand: string;
  model: string;
  version?: string;
  trim?: string;
}

export interface CarFile {
  name: string;
  handle: FileSystemFileHandle;
  brand?: string;
  model?: string;
}

export interface MatchResult {
  requestId: string;
  request: CarRequest;
  matches: CarFile[];
  selectedFile?: CarFile;
  status: 'matched' | 'ambiguous' | 'missing';
}
