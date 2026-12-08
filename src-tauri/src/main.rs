// Simulador operativo 3D – SE Cerro Largo 69 / 23,1 kV (aplicativo desktop offline, Tauri v2)
// Sem janela preta de console no executável de produção.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

/// Grava o relatório operativo (Log SOE / NR-10) na pasta Downloads do usuário e devolve o caminho completo.
#[tauri::command]
fn salvar_relatorio(app: tauri::AppHandle, nome: String, conteudo: String) -> Result<String, String> {
    let pasta = app.path().download_dir().map_err(|e| e.to_string())?;
    let nome_seguro: String = nome
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || "-_.".contains(c) { c } else { '_' })
        .collect();
    let caminho = pasta.join(if nome_seguro.is_empty() { "Relatorio_SE_Cerro_Largo.txt".to_string() } else { nome_seguro });
    std::fs::write(&caminho, conteudo.as_bytes()).map_err(|e| e.to_string())?;
    Ok(caminho.to_string_lossy().into_owned())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![salvar_relatorio])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Simulador SE Cerro Largo");
}
