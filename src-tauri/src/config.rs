use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

static CONFIG_IO_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSelection {
    pub provider_id: String,
    pub model_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionActionItem {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub is_built_in: bool,
    pub icon: Option<String>,
    pub prompt: Option<String>,
    pub search_engine: Option<String>,
    pub model: Option<ModelSelection>,
}

fn default_ctrl_long_press_ms() -> u32 {
    600
}

fn default_true() -> bool {
    true
}

fn default_screenshot_shortcut() -> String {
    "Ctrl+Alt+A".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionSettings {
    pub enabled: bool,
    pub trigger_mode: String, // "selected" | "ctrlkey" | "shortcut"
    pub shortcut: String,
    #[serde(default = "default_ctrl_long_press_ms")]
    pub ctrl_long_press_ms: u32,
    #[serde(default = "default_true")]
    pub screenshot_enabled: bool,
    #[serde(default = "default_screenshot_shortcut")]
    pub screenshot_shortcut: String,
    pub compact: bool,
    pub auto_close: bool,
    pub auto_pin: bool,
    pub follow_toolbar: bool,
    pub remember_win_size: bool,
    pub action_window_opacity: u8,
    pub window_width: u32,
    pub window_height: u32,
    pub filter_mode: String, // "default" | "blacklist" | "whitelist"
    pub filter_list: Vec<String>,
    pub default_model: Option<ModelSelection>,
    pub translate_model: Option<ModelSelection>,
    pub action_items: Vec<SelectionActionItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneralSettings {
    pub theme: String,    // "system" | "light" | "dark"
    pub language: String, // "zh-CN" | "en-US"
    pub autostart: bool,
    pub start_minimized: bool,
    pub proxy_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslateSettings {
    pub preferred_lang: String,
    pub alter_lang: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelConfig {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub enable_web_search: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub provider_type: String, // "openai" | "anthropic" | "gemini"
    pub enabled: bool,
    pub api_key: String,
    pub api_host: String,
    pub models: Vec<ModelConfig>,
    pub is_system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub general: GeneralSettings,
    pub selection: SelectionSettings,
    pub translate: TranslateSettings,
    pub providers: Vec<ProviderConfig>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            general: GeneralSettings {
                theme: "system".to_string(),
                language: "zh-CN".to_string(),
                autostart: false,
                start_minimized: false,
                proxy_url: String::new(),
            },
            selection: SelectionSettings {
                enabled: true,
                trigger_mode: "selected".to_string(),
                shortcut: "Alt+S".to_string(),
                ctrl_long_press_ms: 600,
                screenshot_enabled: true,
                screenshot_shortcut: "Ctrl+Alt+A".to_string(),
                compact: false,
                auto_close: false,
                auto_pin: false,
                follow_toolbar: true,
                remember_win_size: true,
                action_window_opacity: 100,
                window_width: 520,
                window_height: 460,
                filter_mode: "default".to_string(),
                filter_list: vec![],
                default_model: Some(ModelSelection {
                    provider_id: "openai".to_string(),
                    model_id: "gpt-4o-mini".to_string(),
                }),
                translate_model: None,
                action_items: default_action_items(),
            },
            translate: TranslateSettings {
                preferred_lang: "zh-CN".to_string(),
                alter_lang: "en-US".to_string(),
            },
            providers: default_providers(),
        }
    }
}

pub fn default_action_items() -> Vec<SelectionActionItem> {
    vec![
        SelectionActionItem {
            id: "translate".to_string(),
            name: "translate".to_string(),
            enabled: true,
            is_built_in: true,
            icon: Some("languages".to_string()),
            prompt: None,
            search_engine: None,
            model: None,
        },
        SelectionActionItem {
            id: "explain".to_string(),
            name: "explain".to_string(),
            enabled: true,
            is_built_in: true,
            icon: Some("file-question".to_string()),
            prompt: None,
            search_engine: None,
            model: None,
        },
        SelectionActionItem {
            id: "summary".to_string(),
            name: "summary".to_string(),
            enabled: true,
            is_built_in: true,
            icon: Some("scan-text".to_string()),
            prompt: None,
            search_engine: None,
            model: None,
        },
        SelectionActionItem {
            id: "refine".to_string(),
            name: "refine".to_string(),
            enabled: false,
            is_built_in: true,
            icon: Some("wand-sparkles".to_string()),
            prompt: None,
            search_engine: None,
            model: None,
        },
        SelectionActionItem {
            id: "search".to_string(),
            name: "search".to_string(),
            enabled: true,
            is_built_in: true,
            icon: Some("search".to_string()),
            prompt: None,
            search_engine: Some("bing".to_string()),
            model: None,
        },
        SelectionActionItem {
            id: "copy".to_string(),
            name: "copy".to_string(),
            enabled: true,
            is_built_in: true,
            icon: Some("clipboard-copy".to_string()),
            prompt: None,
            search_engine: None,
            model: None,
        },
    ]
}

pub fn default_providers() -> Vec<ProviderConfig> {
    vec![
        ProviderConfig {
            id: "openai".to_string(),
            name: "OpenAI".to_string(),
            provider_type: "openai".to_string(),
            enabled: true,
            api_key: String::new(),
            api_host: "https://api.openai.com".to_string(),
            models: vec![
                ModelConfig {
                    id: "gpt-4o-mini".to_string(),
                    name: "GPT-4o mini".to_string(),
                    enable_web_search: false,
                },
                ModelConfig {
                    id: "gpt-4o".to_string(),
                    name: "GPT-4o".to_string(),
                    enable_web_search: false,
                },
                ModelConfig {
                    id: "o3-mini".to_string(),
                    name: "o3-mini".to_string(),
                    enable_web_search: false,
                },
            ],
            is_system: true,
        },
        ProviderConfig {
            id: "anthropic".to_string(),
            name: "Anthropic".to_string(),
            provider_type: "anthropic".to_string(),
            enabled: false,
            api_key: String::new(),
            api_host: "https://api.anthropic.com".to_string(),
            models: vec![
                ModelConfig {
                    id: "claude-sonnet-4-20250514".to_string(),
                    name: "Claude Sonnet 4".to_string(),
                    enable_web_search: false,
                },
                ModelConfig {
                    id: "claude-3-5-haiku-20241022".to_string(),
                    name: "Claude 3.5 Haiku".to_string(),
                    enable_web_search: false,
                },
            ],
            is_system: true,
        },
        ProviderConfig {
            id: "gemini".to_string(),
            name: "Gemini".to_string(),
            provider_type: "gemini".to_string(),
            enabled: false,
            api_key: String::new(),
            api_host: "https://generativelanguage.googleapis.com".to_string(),
            models: vec![
                ModelConfig {
                    id: "gemini-2.5-flash".to_string(),
                    name: "Gemini 2.5 Flash".to_string(),
                    enable_web_search: false,
                },
                ModelConfig {
                    id: "gemini-2.5-pro".to_string(),
                    name: "Gemini 2.5 Pro".to_string(),
                    enable_web_search: false,
                },
            ],
            is_system: true,
        },
        ProviderConfig {
            id: "deepseek".to_string(),
            name: "DeepSeek".to_string(),
            provider_type: "openai".to_string(),
            enabled: false,
            api_key: String::new(),
            api_host: "https://api.deepseek.com".to_string(),
            models: vec![
                ModelConfig {
                    id: "deepseek-chat".to_string(),
                    name: "DeepSeek-V3".to_string(),
                    enable_web_search: false,
                },
                ModelConfig {
                    id: "deepseek-reasoner".to_string(),
                    name: "DeepSeek-R1".to_string(),
                    enable_web_search: false,
                },
            ],
            is_system: true,
        },
        ProviderConfig {
            id: "siliconflow".to_string(),
            name: "SiliconFlow".to_string(),
            provider_type: "openai".to_string(),
            enabled: false,
            api_key: String::new(),
            api_host: "https://api.siliconflow.cn".to_string(),
            models: vec![
                ModelConfig {
                    id: "Qwen/Qwen2.5-7B-Instruct".to_string(),
                    name: "Qwen2.5-7B-Instruct".to_string(),
                    enable_web_search: false,
                },
                ModelConfig {
                    id: "deepseek-ai/DeepSeek-V3".to_string(),
                    name: "DeepSeek-V3".to_string(),
                    enable_web_search: false,
                },
            ],
            is_system: true,
        },
        ProviderConfig {
            id: "openrouter".to_string(),
            name: "OpenRouter".to_string(),
            provider_type: "openai".to_string(),
            enabled: false,
            api_key: String::new(),
            api_host: "https://openrouter.ai/api".to_string(),
            models: vec![ModelConfig {
                id: "openai/gpt-4o-mini".to_string(),
                name: "OpenAI: GPT-4o mini".to_string(),
                enable_web_search: false,
            }],
            is_system: true,
        },
        ProviderConfig {
            id: "ollama".to_string(),
            name: "Ollama".to_string(),
            provider_type: "openai".to_string(),
            enabled: false,
            api_key: String::new(),
            api_host: "http://localhost:11434".to_string(),
            models: vec![ModelConfig {
                id: "qwen2.5:7b".to_string(),
                name: "qwen2.5:7b".to_string(),
                enable_web_search: false,
            }],
            is_system: true,
        },
    ]
}

fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve config directory: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config directory: {e}"))?;
    Ok(dir.join("config.json"))
}

pub fn load_config(app: &AppHandle) -> AppConfig {
    let Ok(path) = config_file_path(app) else {
        return AppConfig::default();
    };
    if !path.exists() {
        let cfg = AppConfig::default();
        let _ = save_config_to_disk(app, &cfg);
        return cfg;
    }
    let mut cfg = match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str::<AppConfig>(&raw).unwrap_or_default(),
        Err(_) => return AppConfig::default(),
    };
    let mut healed = false;
    let trimmed_ss = cfg.selection.screenshot_shortcut.trim().to_string();
    if trimmed_ss.is_empty() {
        cfg.selection.screenshot_shortcut = "Ctrl+Alt+A".to_string();
        healed = true;
    } else if trimmed_ss != cfg.selection.screenshot_shortcut {
        cfg.selection.screenshot_shortcut = trimmed_ss;
        healed = true;
    }
    let trimmed_sel = cfg.selection.shortcut.trim().to_string();
    if trimmed_sel.is_empty() {
        cfg.selection.shortcut = "Alt+S".to_string();
        healed = true;
    } else if trimmed_sel != cfg.selection.shortcut {
        cfg.selection.shortcut = trimmed_sel;
        healed = true;
    }
    if healed {
        let _ = save_config_to_disk(app, &cfg);
    }
    cfg
}

pub fn save_config_to_disk(app: &AppHandle, config: &AppConfig) -> Result<(), String> {
    let _guard = CONFIG_IO_LOCK.lock();
    let path = config_file_path(app)?;
    let tmp = path.with_extension("json.tmp");
    let json =
        serde_json::to_string_pretty(config).map_err(|e| format!("Serialize error: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("Failed to write config: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to save config: {e}"))?;
    Ok(())
}
