//! Opens the print sheet on a Mac, where `window.print()` does nothing in an app's own web view.
//! Tauri's replacement for it prints without margins on anything older than Safari 18.2, which
//! ignores the ones `styles.css` asks for in `@page`.

use objc2_app_kit::NSPrintInfo;
use objc2_web_kit::WKWebView;

/// The 1.6 cm in `styles.css`, in points.
const MARGIN: f64 = 1.6 / 2.54 * 72.0;

#[tauri::command]
pub fn print_page(window: tauri::WebviewWindow) -> Result<(), String> {
    window.with_webview(|webview| show_sheet(webview.inner().cast())).map_err(|e| e.to_string())
}

fn show_sheet(view: *mut WKWebView) {
    // SAFETY: Tauri calls this on the main thread with the window's own live web view.
    unsafe {
        let view = &*view;
        let Some(window) = view.window() else { return };
        let info = NSPrintInfo::sharedPrintInfo();
        info.setTopMargin(MARGIN);
        info.setRightMargin(MARGIN);
        info.setBottomMargin(MARGIN);
        info.setLeftMargin(MARGIN);
        let job = view.printOperationWithPrintInfo(&info);
        // Some macOS versions refuse to print a view that has no size yet.
        if let Some(page) = job.view() {
            page.setFrame(view.bounds());
        }
        job.setCanSpawnSeparateThread(true);
        job.runOperationModalForWindow_delegate_didRunSelector_contextInfo(&window, None, None, std::ptr::null_mut());
    }
}
