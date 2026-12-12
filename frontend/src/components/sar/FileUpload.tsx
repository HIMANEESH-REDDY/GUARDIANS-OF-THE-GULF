import { useRef, useState } from 'react';
import {
  DEFAULT_MAX_SAR_BYTES,
  DEFAULT_SAR_FORMATS,
  validateSarFile,
} from '../../services/sarApi';

interface FileUploadProps {
  supportedFormats?: string[];
  maxSizeBytes?: number;
  selectedFile: File | null;
  disabled?: boolean;
  onFileAccepted: (file: File) => void;
  onValidationError: (error: string) => void;
}

export function FileUpload({
  supportedFormats = DEFAULT_SAR_FORMATS,
  maxSizeBytes = DEFAULT_MAX_SAR_BYTES,
  selectedFile,
  disabled = false,
  onFileAccepted,
  onValidationError,
}: FileUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    const check = validateSarFile(file, supportedFormats, maxSizeBytes);
    if (!check.valid) {
      onValidationError(check.error ?? 'Invalid SAR image file.');
      return;
    }
    onValidationError('');
    onFileAccepted(file);
  };

  return (
    <div
      className={`os-upload-zone ${dragging ? 'is-dragging' : ''} ${disabled ? 'is-disabled' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!disabled) handleFile(e.dataTransfer.files?.[0]);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={supportedFormats.join(',')}
        className="sr-only"
        aria-label="Upload SAR satellite image"
        disabled={disabled}
        onChange={(e) => {
          handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <div className="os-upload-copy">
        <strong>
          {selectedFile ? `Selected: ${selectedFile.name}` : 'Drag & drop SAR imagery here'}
        </strong>
        <span>
          {selectedFile
            ? `${(selectedFile.size / 1024).toFixed(1)} KB · Ready for preview & analysis`
            : `Supported: ${supportedFormats.join(', ')} · Max ${(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB`}
        </span>
      </div>
      <button
        type="button"
        className="os-btn-secondary"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        Browse files
      </button>
    </div>
  );
}
