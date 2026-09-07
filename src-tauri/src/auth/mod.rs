use qrcode::render::svg;
use qrcode::QrCode;

pub fn qr_login_url(unikey: &str) -> String {
    format!("https://music.163.com/login?codekey={unikey}")
}

pub fn qr_svg(unikey: &str) -> Result<String, String> {
    let url = qr_login_url(unikey);
    let code = QrCode::new(url.as_bytes()).map_err(|e| e.to_string())?;
    Ok(code
        .render::<svg::Color>()
        .min_dimensions(220, 220)
        .dark_color(svg::Color("#0a0a0c"))
        .light_color(svg::Color("#f4f1ef"))
        .build())
}
