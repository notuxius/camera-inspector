use std::{io::{ErrorKind, Read}, time::Duration};

use reqwest::{StatusCode, blocking::Client, header, redirect::Policy};
use serde::{Deserialize, Serialize};

const FORM_ENDPOINT: &str = "https://formspree.io/f/xoedokeq";

#[derive(Deserialize, Serialize)]
enum Category {
    Problem,
    Suggestion,
    #[serde(rename = "Camera support")]
    CameraSupport,
}

#[derive(Deserialize, Serialize)]
enum Method {
    #[serde(rename = "USB")]
    Usb,
    #[serde(rename = "Wi-Fi")]
    Wifi,
    #[serde(rename = "Original photo")]
    Photo,
    #[serde(rename = "Manual selection")]
    Manual,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum FailureStage {
    UsbDiscovery,
    UsbRead,
    WifiDiscovery,
    WifiRead,
    PhotoImport,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureCode {
    NoCameraDetected,
    NotConnected,
    PermissionDenied,
    TimedOut,
    ConnectionRefused,
    ConnectionReset,
    NetworkUnreachable,
    HostUnreachable,
    UnexpectedEof,
    InvalidData,
    NotFound,
    Unsupported,
    Interrupted,
    Other,
}

impl From<ErrorKind> for FailureCode {
    fn from(kind: ErrorKind) -> Self {
        match kind {
            ErrorKind::NotConnected => Self::NotConnected,
            ErrorKind::PermissionDenied => Self::PermissionDenied,
            ErrorKind::TimedOut => Self::TimedOut,
            ErrorKind::ConnectionRefused => Self::ConnectionRefused,
            ErrorKind::ConnectionReset => Self::ConnectionReset,
            ErrorKind::NetworkUnreachable => Self::NetworkUnreachable,
            ErrorKind::HostUnreachable => Self::HostUnreachable,
            ErrorKind::UnexpectedEof => Self::UnexpectedEof,
            ErrorKind::InvalidData => Self::InvalidData,
            ErrorKind::NotFound => Self::NotFound,
            ErrorKind::Unsupported => Self::Unsupported,
            ErrorKind::Interrupted => Self::Interrupted,
            _ => Self::Other,
        }
    }
}

#[derive(Deserialize)]
struct Diagnostics {
    model: Option<String>,
    firmware: Option<String>,
    method: Option<Method>,
    failure_stage: Option<FailureStage>,
    error_code: Option<FailureCode>,
}

#[derive(Deserialize)]
pub struct Feedback {
    category: Category,
    message: String,
    email: Option<String>,
    diagnostics: Option<Diagnostics>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub enum SendError {
    Invalid,
    RateLimited,
    Unconfirmed,
}

impl Feedback {
    fn body(&self, platform: &str) -> Result<Vec<u8>, SendError> {
        let message = self.message.trim();
        let email = self.email.as_deref().map(str::trim).filter(|email| !email.is_empty());
        if message.is_empty() || message.chars().count() > 4000 || email.is_some_and(|email| {
            email.len() > 254 || email.chars().any(|character| character.is_whitespace() || character.is_control())
                || !email.split_once('@').is_some_and(|(local, domain)| !local.is_empty() && !domain.is_empty() && !domain.contains('@'))
        }) {
            return Err(SendError::Invalid);
        }

        let mut fields = serde_json::json!({ "category": self.category, "message": message });
        if let Some(email) = email {
            fields["email"] = email.into();
        }
        if let Some(details) = &self.diagnostics {
            fields["app_version"] = env!("CARGO_PKG_VERSION").into();
            fields["operating_system"] = platform.into();
            for (field, value) in [("camera_model", &details.model), ("firmware", &details.firmware)] {
                if let Some(value) = value.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
                    if value.chars().count() > 160 || value.chars().any(char::is_control) {
                        return Err(SendError::Invalid);
                    }
                    fields[field] = value.into();
                }
            }
            if let Some(method) = &details.method {
                fields["method"] = serde_json::json!(method);
            }
            if matches!(self.category, Category::Problem) {
                if let Some(stage) = &details.failure_stage {
                    fields["failure_stage"] = serde_json::json!(stage);
                }
                if let Some(code) = &details.error_code {
                    fields["error_code"] = serde_json::json!(code);
                }
            }
        }
        serde_json::to_vec(&fields).map_err(|_| SendError::Invalid)
    }

    pub fn send(&self, platform: &str) -> Result<(), SendError> {
        let body = self.body(platform)?;
        let client = Client::builder()
            .https_only(true)
            .redirect(Policy::none())
            .retry(reqwest::retry::never())
            .timeout(Duration::from_secs(12))
            .build().map_err(|_| SendError::Unconfirmed)?;
        let response = client.post(FORM_ENDPOINT)
            .header(header::ACCEPT, "application/json")
            .header(header::CONTENT_TYPE, "application/json")
            .body(body)
            .send().map_err(|_| SendError::Unconfirmed)?;
        match response.status() {
            StatusCode::TOO_MANY_REQUESTS => Err(SendError::RateLimited),
            status if status.is_success() && accepted(response) => Ok(()),
            _ => Err(SendError::Unconfirmed),
        }
    }
}

fn accepted(response: impl Read) -> bool {
    let Ok(result) = serde_json::from_reader::<_, serde_json::Value>(response.take(16 * 1024)) else {
        return false;
    };
    result.get("error").is_none() && result.get("errors").is_none()
        && result.get("next").and_then(serde_json::Value::as_str).is_some_and(|next| !next.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_only_selected_fields_and_never_serializes_the_camera_report() {
        let input = serde_json::json!({
            "category": "Problem", "message": "Test report",
            "serial": "secret", "address": "192.0.2.1", "model": "Old camera"
        });
        let report: Feedback = serde_json::from_value(input.clone()).unwrap();
        let fields: serde_json::Value = serde_json::from_slice(&report.body("Windows").unwrap()).unwrap();
        assert_eq!(fields, serde_json::json!({ "category": "Problem", "message": "Test report" }));

        let mut input = input;
        input["diagnostics"] = serde_json::json!({ "method": "Wi-Fi", "serial": "secret", "path": "private" });
        let report: Feedback = serde_json::from_value(input).unwrap();
        let fields: serde_json::Value = serde_json::from_slice(&report.body("Windows").unwrap()).unwrap();
        assert_eq!(fields, serde_json::json!({
            "category": "Problem", "message": "Test report", "method": "Wi-Fi",
            "app_version": env!("CARGO_PKG_VERSION"), "operating_system": "Windows"
        }));
    }

    #[test]
    fn rejects_empty_reports() {
        let report = Feedback { category: Category::Problem, message: " \n".into(), email: None, diagnostics: None };
        assert_eq!(report.body("Windows"), Err(SendError::Invalid));
    }

    #[test]
    fn includes_failure_details_only_for_problem_reports() {
        for category in ["Problem", "Suggestion", "Camera support"] {
            let report: Feedback = serde_json::from_value(serde_json::json!({
                "category": category, "message": "Test report",
                "diagnostics": {
                    "method": "Wi-Fi", "failure_stage": "wifi_read",
                    "error_code": FailureCode::from(ErrorKind::TimedOut)
                }
            })).unwrap();
            let fields: serde_json::Value = serde_json::from_slice(&report.body("Windows").unwrap()).unwrap();
            assert_eq!(fields["method"], "Wi-Fi");
            if category == "Problem" {
                assert_eq!(fields["failure_stage"], "wifi_read");
                assert_eq!(fields["error_code"], "timed_out");
            } else {
                assert!(fields.get("failure_stage").is_none());
                assert!(fields.get("error_code").is_none());
            }
        }
    }

    #[test]
    fn rejects_freeform_failure_diagnostics() {
        for key in ["failure_stage", "error_code"] {
            let mut input = serde_json::json!({
                "category": "Problem", "message": "Test report", "diagnostics": {},
            });
            input["diagnostics"][key] = "Could not open C:\\Private\\example.nef".into();
            assert!(serde_json::from_value::<Feedback>(input).is_err());
        }
    }

    #[test]
    fn requires_formspree_json_confirmation() {
        assert!(accepted(r#"{"next":"https://formspree.io/thanks"}"#.as_bytes()));
        assert!(!accepted(r#"{"error":"Captcha required"}"#.as_bytes()));
        assert!(!accepted(b"<html>Verify your submission</html>".as_slice()));
    }
}
