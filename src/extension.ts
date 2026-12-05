import * as vscode from 'vscode';
import * as os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const outputChannel = vscode.window.createOutputChannel('Image Metadata Extension');

// exiftool-vendored never settles a task when it cannot start ExifTool (for
// example when the platform's exiftool-vendored.* package is missing), so
// every call into ExifTool gets a time limit.
const EXIFTOOL_STARTUP_TIMEOUT_MS = 20000;
const EXIFTOOL_READ_TIMEOUT_MS = 30000;

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000} seconds`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Lazy-load ExifTool to avoid import failures crashing the extension
let ExifToolClass: any = null;
async function loadExifToolClass() {
    if (!ExifToolClass) {
        outputChannel.appendLine('Attempting to load ExifTool class...');
        try {
            // Try CommonJS require first (more compatible with VS Code sandbox)
            outputChannel.appendLine('Trying CommonJS require approach...');
            const exiftoolVendored = require('exiftool-vendored');
            ExifToolClass = exiftoolVendored.ExifTool;
            outputChannel.appendLine('✓ Successfully loaded ExifTool class via CommonJS require');
        } catch (requireError) {
            outputChannel.appendLine(`✗ CommonJS require failed: ${requireError instanceof Error ? requireError.message : String(requireError)}`);

            // Fall back to dynamic ES Module import
            outputChannel.appendLine('Falling back to dynamic ES Module import...');
            try {
                const module = await import('exiftool-vendored');
                ExifToolClass = module.ExifTool;
                outputChannel.appendLine('✓ Successfully loaded ExifTool class via dynamic import');
            } catch (importError) {
                outputChannel.appendLine(`✗ Dynamic import also failed: ${importError instanceof Error ? importError.message : String(importError)}`);
                throw importError;
            }
        }
    }
    return ExifToolClass;
}

export function activate(context: vscode.ExtensionContext) {
    console.log("Debug: Image Metadata Extension is now active.");
    outputChannel.appendLine('Image Metadata Extension is now active!');
    outputChannel.appendLine(`Platform: ${os.platform()} ${os.arch()}`);
    outputChannel.appendLine(`Node.js version: ${process.version}`);
    outputChannel.appendLine(`VS Code version: ${vscode.version}`);

    const metadataProvider = new MetadataProvider();
    const scheme = 'image-metadata';
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(scheme, metadataProvider));

    let disposable = vscode.commands.registerCommand('extension.inspectImageMetadata', async (uri: vscode.Uri | undefined) => {
        console.log("Debug: Inspect Image Metadata command executed.");
        outputChannel.appendLine("Inspect Image Metadata command executed.");

        try {
            if (uri) {
                // Open the image using vscode.open
                await vscode.commands.executeCommand('vscode.open', uri, { preview: false, viewColumn: vscode.ViewColumn.One });
                // Show metadata in the second column
                await showMetadata(uri, vscode.ViewColumn.Two);
            } else {
                const fileUris = await vscode.window.showOpenDialog({
                    canSelectMany: false,
                    openLabel: 'Open',
                    filters: { 'Images': ['png', 'webp', 'jpg', 'jpeg'] }
                });

                if (fileUris && fileUris.length > 0) {
                    await vscode.commands.executeCommand('vscode.open', fileUris[0], { preview: false, viewColumn: vscode.ViewColumn.One });
                    await showMetadata(fileUris[0], vscode.ViewColumn.Two);
                } else {
                    console.log("Debug: No image file was selected.");
                    outputChannel.appendLine('No image file was selected.');
                }
            }
        } catch (error) {
            const errorMessage = `Error executing command: ${error instanceof Error ? error.message : String(error)}`;
            console.error("Debug: " + errorMessage);
            outputChannel.appendLine(errorMessage);
            vscode.window.showErrorMessage(`Image Metadata Inspector: ${errorMessage}`);
        }
    });

    context.subscriptions.push(disposable);
    context.subscriptions.push(metadataProvider);
}

async function showMetadata(fileUri: vscode.Uri, viewColumn: vscode.ViewColumn) {
    const fileName = fileUri.fsPath.split('\\').pop() || fileUri.fsPath.split('/').pop() || 'Unknown';
    console.log(`Debug: Showing image metadata for ${fileName}`);
    outputChannel.appendLine(`Showing image metadata for ${fileName}...`);

    const scheme = 'image-metadata';
    const supportedExtensions = ['.png', '.webp', '.jpg', '.jpeg'];
    const fileExtension = fileName.toLowerCase().substring(fileName.lastIndexOf('.'));
    
    if (supportedExtensions.includes(fileExtension)) {
        const metadataUri = vscode.Uri.parse(`${scheme}:${fileUri.fsPath}.metadata`);
        try {
            const doc = await vscode.workspace.openTextDocument(metadataUri);
            await vscode.window.showTextDocument(doc, { viewColumn: viewColumn, preserveFocus: true });
        } catch (e) {
            const errorMessage = `Failed to show image metadata for ${fileName}: ${e instanceof Error ? e.message : String(e)}`;
            console.log(`Debug: ${errorMessage}`);
            outputChannel.appendLine(errorMessage);
            vscode.window.showErrorMessage(`Image Metadata Inspector: ${errorMessage}`);
        }
    } else {
        const errorMessage = `Unsupported file type: ${fileExtension}`;
        outputChannel.appendLine(errorMessage);
        vscode.window.showWarningMessage(`Image Metadata Inspector: ${errorMessage}`);
    }
}

class MetadataProvider implements vscode.TextDocumentContentProvider {
    private exifTool: any = null;
    private useNativeExifTool: boolean = false;
    private initializationPromise: Promise<void> | null = null;
    private initializationError: string | null = null;

    constructor() {
        // Start initialization but don't wait for it
        this.initializationPromise = this.initializeExifTool();
    }

    private async initializeExifTool() {
        if (this.exifTool || this.useNativeExifTool) {
            // Already initialized successfully
            return;
        }

        outputChannel.appendLine('Attempting to initialize ExifTool...');
        
        try {
            // Try to initialize with exiftool-vendored first
            const ExifTool = await loadExifToolClass();
            // On macOS/Linux, run the vendored script as `perl exiftool`
            // instead of relying on its shebang and execute permission, which
            // a package built on Windows does not keep.
            const candidate = new ExifTool({ ignoreShebang: os.platform() !== 'win32' });
            // Creating the instance starts nothing, so start ExifTool now to
            // find out whether it actually works on this machine.
            try {
                const version = await withTimeout(candidate.version(), EXIFTOOL_STARTUP_TIMEOUT_MS, 'Starting vendored ExifTool');
                this.exifTool = candidate;
                this.initializationError = null; // Clear any previous errors
                outputChannel.appendLine(`ExifTool (vendored) ${version} initialized successfully`);
                return;
            } catch (startError) {
                candidate.end().catch(() => { /* already failing */ });
                throw startError;
            }
        } catch (error) {
            const vendoredError = `Failed to initialize vendored ExifTool: ${error instanceof Error ? error.message : String(error)}`;
            outputChannel.appendLine(vendoredError);
            console.warn("Debug: " + vendoredError);
            
            // Fall back to native exiftool
            try {
                await execFileAsync('exiftool', ['-ver'], { timeout: EXIFTOOL_STARTUP_TIMEOUT_MS });
                this.useNativeExifTool = true;
                this.initializationError = null; // Clear any previous errors
                outputChannel.appendLine('Native ExifTool found and will be used as fallback');
                return;
            } catch (nativeError) {
                const fallbackError = 'No native ExifTool found either. Extension may not work properly on this platform.';
                outputChannel.appendLine(fallbackError);
                this.initializationError = `Platform compatibility issue: ${vendoredError}. Native ExifTool not available.`;
                
                // Show a one-time platform notification
                this.showPlatformNotification();
            }
        }
    }

    private showPlatformNotification() {
        const platform = os.platform();
        let message = `Image Metadata Inspector may not work on ${platform}. `;
        
        if (platform === 'darwin') {
            message += 'macOS support is being worked on. You can install ExifTool via: brew install exiftool';
        } else if (platform === 'linux') {
            message += 'Linux support is being worked on. You can install ExifTool via your package manager.';
        }

        vscode.window.showWarningMessage(message, 'View Output', 'Dismiss').then(selection => {
            if (selection === 'View Output') {
                outputChannel.show();
            }
        });
    }

    async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
        const fileUri = vscode.Uri.file(uri.path.replace('.metadata', ''));
        const fileName = fileUri.fsPath.split('\\').pop() || fileUri.fsPath.split('/').pop() || 'Unknown';

        // Wait for initialization to complete
        if (this.initializationPromise) {
            await this.initializationPromise;
        }

        const platformInfo = `Platform: ${os.platform()} ${os.arch()}\nNode.js: ${process.version}\nVS Code: ${vscode.version}`;

        if (this.initializationError) {
            return `Image Metadata Inspector - Initialization Error\n${'='.repeat(50)}\n\n${this.initializationError}\n\n${platformInfo}\n\nPlease check the Output panel (View > Output > Image Metadata Extension) for detailed error information.\n\nFor support, please visit: https://github.com/Gerkinfeltser/image-metadata-display/issues`;
        }

        try {
            if (this.exifTool && !this.useNativeExifTool) {
                // Use vendored ExifTool
                return await this.getMetadataWithVendored(fileUri, fileName);
            } else if (this.useNativeExifTool) {
                // Use native ExifTool
                return await this.getMetadataWithNative(fileUri, fileName);
            } else {
                throw new Error('No ExifTool available');
            }
        } catch (err) {
            const errorMessage = `Failed to read image metadata for ${fileName}: ${err instanceof Error ? err.message : String(err)}`;
            console.log(`Debug: ${errorMessage}`);
            outputChannel.appendLine(errorMessage);
            return `Error Reading Metadata\n${'='.repeat(50)}\n\n${errorMessage}\n\nFile: ${fileUri.fsPath}\n${platformInfo}\n\nPlease check the Output panel for more details.`;
        }
    }

    private async getMetadataWithVendored(fileUri: vscode.Uri, fileName: string): Promise<string> {
        if (!this.exifTool) throw new Error('Vendored ExifTool not available');
        
        outputChannel.appendLine(`Reading metadata with vendored ExifTool: ${fileUri.fsPath}`);
        const metadata = await withTimeout<Record<string, unknown>>(this.exifTool.read(fileUri.fsPath), EXIFTOOL_READ_TIMEOUT_MS, 'Reading metadata with vendored ExifTool');
        outputChannel.appendLine(`Successfully read ${Object.keys(metadata).length} metadata fields using vendored ExifTool`);
        return this.formatMetadata(metadata, fileName, 'Vendored ExifTool');
    }

    private async getMetadataWithNative(fileUri: vscode.Uri, fileName: string): Promise<string> {
        outputChannel.appendLine(`Reading metadata with native ExifTool: ${fileUri.fsPath}`);
        const { stdout } = await execFileAsync('exiftool', ['-json', fileUri.fsPath], { timeout: EXIFTOOL_READ_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
        const metadataArray = JSON.parse(stdout);
        const metadata = metadataArray[0] || {};
        outputChannel.appendLine(`Successfully read ${Object.keys(metadata).length} metadata fields using native ExifTool`);
        return this.formatMetadata(metadata, fileName, 'Native ExifTool');
    }

    private formatMetadata(metadata: any, fileName: string, toolType: string): string {
        const metadataEntries = Object.entries(metadata).map(([key, value]) => {
            let formattedValue = value;
            if (typeof value === 'string' && this.isJsonString(value)) {
                try {
                    formattedValue = `\n${JSON.stringify(JSON.parse(value), null, 2)}`;
                } catch (jsonError) {
                    formattedValue = value;
                }
            }
            return `${key}: ${formattedValue}`;
        });
        
        const header = `Image Metadata for: ${fileName}\nUsing: ${toolType}\nPlatform: ${os.platform()} ${os.arch()}\n${'='.repeat(50)}\n\n`;
        return header + metadataEntries.join('\n');
    }

    private isJsonString(str: string): boolean {
        try {
            JSON.parse(str);
            return true;
        } catch (e) {
            return false;
        }
    }

    dispose() {
        if (this.exifTool) {
            this.exifTool.end().catch((error: Error) => {
                console.error('Error disposing ExifTool:', error);
            });
        }
    }
}

export function deactivate() {
    console.log("Debug: Image Metadata Extension is now deactivated.");
    outputChannel.appendLine('Image Metadata Extension is now deactivated.');
}