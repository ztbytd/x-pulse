import type { TranslationEntries } from '../types';

export const settingsMessages = {
  "热门内容与关键词读取": {
    "en": "Read trending posts and keywords",
    "ja": "人気投稿とキーワードを取得",
    "ko": "인기 게시물 및 키워드 조회",
    "es": "Consultar publicaciones populares y palabras clave"
  },
  "X 官方 API": {
    "en": "X official API",
    "ja": "X 公式 API",
    "ko": "X 공식 API",
    "es": "API oficial de X"
  },
  "OAuth 1.0a 内容发布": {
    "en": "Publish with OAuth 1.0a",
    "ja": "OAuth 1.0a で投稿",
    "ko": "OAuth 1.0a로 게시",
    "es": "Publicar con OAuth 1.0a"
  },
  "尚未配置": {
    "en": "Not configured",
    "ja": "未設定",
    "ko": "미설정",
    "es": "Sin configurar"
  },
  "来自部署环境": {
    "en": "From deployment environment",
    "ja": "実行環境の設定を使用",
    "ko": "배포 환경에서 설정됨",
    "es": "Del entorno de despliegue"
  },
  "已加密保存": {
    "en": "Saved and encrypted",
    "ja": "暗号化して保存済み",
    "ko": "암호화하여 저장됨",
    "es": "Guardado y cifrado"
  },
  "已停用": {
    "en": "Disabled",
    "ja": "無効",
    "ko": "비활성화됨",
    "es": "Desactivado"
  },
  "新凭据已加密保存，后续请求立即使用新配置。": {
    "en": "New credentials are encrypted and saved. Subsequent requests use the new settings immediately.",
    "ja": "新しい認証情報を暗号化して保存しました。以降のリクエストには新しい設定が直ちに適用されます。",
    "ko": "새 인증 정보를 암호화하여 저장했습니다. 이후 요청부터 새 설정이 즉시 적용됩니다.",
    "es": "Las nuevas credenciales se han cifrado y guardado. Las siguientes solicitudes usarán la nueva configuración."
  },
  "该服务已停用；部署环境中的旧凭据也不会回退启用。": {
    "en": "This service is disabled. Previous credentials in the deployment environment will also remain disabled.",
    "ja": "このサービスを無効にしました。実行環境の古い認証情報も使用されません。",
    "ko": "서비스를 비활성화했습니다. 배포 환경의 이전 인증 정보도 사용하지 않습니다.",
    "es": "El servicio está desactivado. Las credenciales anteriores del entorno de despliegue también permanecerán desactivadas."
  },
  "{message} 本次费用估算 {cost}。": {
    "en": "{message} Estimated cost: {cost}.",
    "ja": "{message} 今回の推定費用は {cost} です。",
    "ko": "{message} 이번 예상 비용은 {cost}입니다.",
    "es": "{message} Coste estimado: {cost}."
  },
  "{source} · 连接未验证": {
    "en": "{source} · Connection not verified",
    "ja": "{source} · 接続未確認",
    "ko": "{source} · 연결 미확인",
    "es": "{source} · Conexión sin verificar"
  },
  "未配置": {
    "en": "Not configured",
    "ja": "未設定",
    "ko": "미설정",
    "es": "Sin configurar"
  },
  "无法读取已保存凭据，请在服务端配置原 MASTER_KEY。": {
    "en": "Saved credentials cannot be read. Configure the original MASTER_KEY on the server.",
    "ja": "保存済みの認証情報を読み込めません。サーバーに元の MASTER_KEY を設定してください。",
    "ko": "저장된 인증 정보를 읽을 수 없습니다. 서버에 기존 MASTER_KEY를 설정하세요.",
    "es": "No se pueden leer las credenciales guardadas. Configura la MASTER_KEY original en el servidor."
  },
  "凭据解密失败，请核对主密钥或重新保存完整凭据。": {
    "en": "Credentials could not be decrypted. Check the master key or save the complete credentials again.",
    "ja": "認証情報を復号できません。マスターキーを確認するか、認証情報をすべて再保存してください。",
    "ko": "인증 정보를 복호화할 수 없습니다. 마스터 키를 확인하거나 전체 인증 정보를 다시 저장하세요.",
    "es": "No se han podido descifrar las credenciales. Revisa la clave maestra o guarda de nuevo las credenciales completas."
  },
  "服务凭据": {
    "en": "Service credentials",
    "ja": "サービスの認証情報",
    "ko": "서비스 인증 정보",
    "es": "Credenciales del servicio"
  },
  "保存服务凭据": {
    "en": "Save service credentials",
    "ja": "サービスの認証情報を保存",
    "ko": "서비스 인증 정보 저장",
    "es": "Guardar credenciales del servicio"
  },
  "{name} 新 {field}": {
    "en": "New {field} for {name}",
    "ja": "{name} の新しい {field}",
    "ko": "{name}의 새 {field}",
    "es": "Nuevo {field} de {name}"
  },
  "••••{suffix}（已保存）": {
    "en": "••••{suffix} (saved)",
    "ja": "••••{suffix}（保存済み）",
    "ko": "••••{suffix} (저장됨)",
    "es": "••••{suffix} (guardado)"
  },
  "输入完整新密钥": {
    "en": "Enter the complete new key",
    "ja": "新しいキーをすべて入力",
    "ko": "새 키 전체 입력",
    "es": "Introduce la nueva clave completa"
  },
  "正在加密保存…": {
    "en": "Encrypting and saving…",
    "ja": "暗号化して保存中…",
    "ko": "암호화하여 저장 중…",
    "es": "Cifrando y guardando…"
  },
  "加密保存新凭据": {
    "en": "Encrypt and save new credentials",
    "ja": "新しい認証情報を暗号化して保存",
    "ko": "새 인증 정보 암호화 저장",
    "es": "Cifrar y guardar nuevas credenciales"
  },
  "已保存内容以脱敏占位显示。留空保留原值，填写完整新凭据后保存替换。": {
    "en": "Saved values are masked. Leave blank to keep them, or enter complete new credentials to replace them.",
    "ja": "保存済みの値はマスク表示されます。空欄なら保持され、新しい認証情報をすべて入力して保存すると置き換わります。",
    "ko": "저장된 값은 마스킹됩니다. 비워 두면 유지되며, 새 인증 정보 전체를 입력하고 저장하면 교체됩니다.",
    "es": "Los valores guardados aparecen ocultos. Déjalos en blanco para conservarlos o introduce las nuevas credenciales completas para sustituirlos."
  },
  "填写完整凭据后加密保存。": {
    "en": "Enter complete credentials to save them encrypted.",
    "ja": "認証情報をすべて入力して暗号化保存します。",
    "ko": "전체 인증 정보를 입력하여 암호화 저장하세요.",
    "es": "Introduce las credenciales completas para guardarlas cifradas."
  },
  "正在验证…": {
    "en": "Verifying…",
    "ja": "確認中…",
    "ko": "확인 중…",
    "es": "Verificando…"
  },
  "验证连接": {
    "en": "Verify connection",
    "ja": "接続を確認",
    "ko": "연결 확인",
    "es": "Verificar conexión"
  },
  "清除并停用": {
    "en": "Clear and disable",
    "ja": "削除して無効化",
    "ko": "삭제 및 비활성화",
    "es": "Borrar y desactivar"
  },
  "连接测试费率尚未配置，请在部署环境补充后验证。": {
    "en": "The connection test rate is not configured. Add it to the deployment environment before verifying.",
    "ja": "接続テストの料金が未設定です。実行環境に設定してから確認してください。",
    "ko": "연결 테스트 요금이 설정되지 않았습니다. 배포 환경에 추가한 후 확인하세요.",
    "es": "La tarifa de prueba de conexión no está configurada. Añádela al entorno de despliegue antes de verificar."
  },
  "每次验证按配置估算 {cost}，通过预算控制后调用真实服务。": {
    "en": "Each verification is estimated at {cost}. The live service is called after the budget check.",
    "ja": "確認 1 回あたりの推定費用は {cost} です。予算確認後に実際のサービスを呼び出します。",
    "ko": "확인 1회당 예상 비용은 {cost}입니다. 예산 확인 후 실제 서비스를 호출합니다.",
    "es": "Cada verificación tiene un coste estimado de {cost}. El servicio real se consulta tras comprobar el presupuesto."
  },
  "确认清除并停用 {name}？该操作也会停用部署环境中的回退凭据，重新启用需保存完整新凭据。": {
    "en": "Clear and disable {name}? This also disables fallback credentials in the deployment environment. Save complete new credentials to enable it again.",
    "ja": "{name} の認証情報を削除して無効にしますか？実行環境の代替認証情報も無効になります。再度有効にするには新しい認証情報をすべて保存してください。",
    "ko": "{name}의 인증 정보를 삭제하고 비활성화할까요? 배포 환경의 대체 인증 정보도 비활성화됩니다. 다시 사용하려면 새 인증 정보 전체를 저장하세요.",
    "es": "¿Borrar y desactivar {name}? También se desactivarán las credenciales alternativas del entorno de despliegue. Guarda nuevas credenciales completas para volver a activarlo."
  },
  "确认清除": {
    "en": "Confirm deletion",
    "ja": "削除を確認",
    "ko": "삭제 확인",
    "es": "Confirmar borrado"
  },
  "取消": {
    "en": "Cancel",
    "ja": "キャンセル",
    "ko": "취소",
    "es": "Cancelar"
  },
  "缓存与默认地区已更新。": {
    "en": "Cache and default region updated.",
    "ja": "キャッシュと既定の地域を更新しました。",
    "ko": "캐시 및 기본 지역을 업데이트했습니다.",
    "es": "Se han actualizado la caché y la región predeterminada."
  },
  "请输入有效的地区 WOEID。": {
    "en": "Enter a valid region WOEID.",
    "ja": "有効な地域 WOEID を入力してください。",
    "ko": "유효한 지역 WOEID를 입력하세요.",
    "es": "Introduce un WOEID de región válido."
  },
  "系统设置": {
    "en": "Settings",
    "ja": "システム設定",
    "ko": "시스템 설정",
    "es": "Configuración"
  },
  "主密钥已配置，新凭据使用 AES-256-GCM 加密保存。": {
    "en": "The master key is configured. New credentials are saved with AES-256-GCM encryption.",
    "ja": "マスターキーは設定済みです。新しい認証情報は AES-256-GCM で暗号化して保存されます。",
    "ko": "마스터 키가 설정되었습니다. 새 인증 정보는 AES-256-GCM으로 암호화하여 저장됩니다.",
    "es": "La clave maestra está configurada. Las nuevas credenciales se guardan cifradas con AES-256-GCM."
  },
  "保存凭据需要先在服务端配置 MASTER_KEY（64 位十六进制）。主密钥不通过页面设置。": {
    "en": "Configure MASTER_KEY on the server before saving credentials (64 hexadecimal characters). The master key is not set through this page.",
    "ja": "認証情報を保存する前に、サーバーに MASTER_KEY（16 進数 64 文字）を設定してください。マスターキーはこのページでは設定しません。",
    "ko": "인증 정보를 저장하려면 서버에 MASTER_KEY(64자리 16진수)를 먼저 설정하세요. 마스터 키는 이 페이지에서 설정하지 않습니다.",
    "es": "Configura MASTER_KEY en el servidor antes de guardar credenciales (64 caracteres hexadecimales). La clave maestra no se configura desde esta página."
  },
  "旧版 OAuth 1.0a 配置（仅适用于已启用的旧应用）": {
    "en": "Legacy OAuth 1.0a settings (for existing enabled apps only)",
    "ja": "従来の OAuth 1.0a 設定（有効化済みの旧アプリのみ）",
    "ko": "기존 OAuth 1.0a 설정(활성화된 이전 앱 전용)",
    "es": "Configuración heredada de OAuth 1.0a (solo para aplicaciones antiguas ya habilitadas)"
  },
  "正在读取凭据状态…": {
    "en": "Loading credential status…",
    "ja": "認証情報の状態を読み込み中…",
    "ko": "인증 정보 상태 불러오는 중…",
    "es": "Cargando el estado de las credenciales…"
  },
  "查询默认设置": {
    "en": "Query defaults",
    "ja": "検索の既定設定",
    "ko": "조회 기본 설정",
    "es": "Valores predeterminados de consulta"
  },
  "榜单缓存时间": {
    "en": "Ranking cache duration",
    "ja": "ランキングのキャッシュ期間",
    "ko": "순위 캐시 기간",
    "es": "Duración de la caché de clasificaciones"
  },
  "{count} 分钟": {
    "en": "{count} min",
    "ja": "{count} 分",
    "ko": "{count}분",
    "es": "{count} min"
  },
  "相同查询优先复用缓存，减少重复消耗。": {
    "en": "Identical queries reuse cached results to reduce repeated costs.",
    "ja": "同じ検索ではキャッシュを優先して利用し、重複する費用を抑えます。",
    "ko": "같은 조회는 캐시를 우선 재사용하여 중복 비용을 줄입니다.",
    "es": "Las consultas idénticas reutilizan la caché para reducir costes repetidos."
  },
  "趋势默认地区": {
    "en": "Default trends region",
    "ja": "トレンドの既定地域",
    "ko": "트렌드 기본 지역",
    "es": "Región predeterminada de tendencias"
  },
  "全球": {
    "en": "Worldwide",
    "ja": "全世界",
    "ko": "전 세계",
    "es": "Todo el mundo"
  },
  "美国": {
    "en": "United States",
    "ja": "米国",
    "ko": "미국",
    "es": "Estados Unidos"
  },
  "日本": {
    "en": "Japan",
    "ja": "日本",
    "ko": "일본",
    "es": "Japón"
  },
  "韩国": {
    "en": "South Korea",
    "ja": "韓国",
    "ko": "대한민국",
    "es": "Corea del Sur"
  },
  "自定义 WOEID": {
    "en": "Custom WOEID",
    "ja": "カスタム WOEID",
    "ko": "사용자 지정 WOEID",
    "es": "WOEID personalizado"
  },
  "自定义地区WOEID": {
    "en": "Custom region WOEID",
    "ja": "カスタム地域 WOEID",
    "ko": "사용자 지정 지역 WOEID",
    "es": "WOEID de región personalizado"
  },
  "输入地区 WOEID": {
    "en": "Enter region WOEID",
    "ja": "地域 WOEID を入力",
    "ko": "지역 WOEID 입력",
    "es": "Introduce el WOEID de la región"
  },
  "地区应用于趋势词；热门候选集使用全球搜索。": {
    "en": "The region applies to trending keywords. Popular candidates use worldwide search.",
    "ja": "地域設定はトレンドキーワードに適用されます。人気投稿の候補は全世界を検索します。",
    "ko": "지역 설정은 트렌드 키워드에 적용됩니다. 인기 후보는 전 세계 검색을 사용합니다.",
    "es": "La región se aplica a las palabras en tendencia. Los candidatos populares usan búsquedas globales."
  },
  "保存偏好": {
    "en": "Save preferences",
    "ja": "設定を保存",
    "ko": "환경 설정 저장",
    "es": "Guardar preferencias"
  },
  "测试服务": {
    "en": "Test service",
    "ja": "テストサービス",
    "ko": "테스트 서비스",
    "es": "Servicio de prueba"
  },
  "本地缓存": {
    "en": "Local cache",
    "ja": "ローカルキャッシュ",
    "ko": "로컬 캐시",
    "es": "Caché local"
  },
  "X 官方": {
    "en": "X official",
    "ja": "X 公式",
    "ko": "X 공식",
    "es": "X oficial"
  },
  "AI 模型": {
    "en": "AI model",
    "ja": "AI モデル",
    "ko": "AI 모델",
    "es": "Modelo de IA"
  },
  "DeepSeek 检索": {
    "en": "DeepSeek Search",
    "ja": "DeepSeek 検索",
    "ko": "DeepSeek 검색",
    "es": "Búsqueda DeepSeek"
  },
  "Tavily 检索": {
    "en": "Tavily Search",
    "ja": "Tavily 検索",
    "ko": "Tavily 검색",
    "es": "Búsqueda Tavily"
  },
  "Exa 检索": {
    "en": "Exa Search",
    "ja": "Exa 検索",
    "ko": "Exa 검색",
    "es": "Búsqueda Exa"
  },
  "Brave 检索": {
    "en": "Brave Search",
    "ja": "Brave 検索",
    "ko": "Brave 검색",
    "es": "Búsqueda Brave"
  },
  "读取与生成费用": {
    "en": "Read and generation costs",
    "ja": "取得・生成費用",
    "ko": "조회 및 생성 비용",
    "es": "Costes de consulta y generación"
  },
  "发布费用": {
    "en": "Publishing costs",
    "ja": "投稿費用",
    "ko": "게시 비용",
    "es": "Costes de publicación"
  },
  "USD · UTC 日期": {
    "en": "USD · UTC dates",
    "ja": "USD · UTC 日付",
    "ko": "USD · UTC 날짜",
    "es": "USD · Fechas UTC"
  },
  "本月尚无收费记录": {
    "en": "No charges this month",
    "ja": "今月の請求記録はありません",
    "ko": "이번 달 청구 내역 없음",
    "es": "Sin cargos este mes"
  },
  "产生费用后，按日展示读取与发布消耗。": {
    "en": "Daily read and publishing costs appear after charges are recorded.",
    "ja": "費用が発生すると、取得・投稿費用が日別に表示されます。",
    "ko": "비용이 발생하면 일별 조회 및 게시 비용이 표시됩니다.",
    "es": "Los costes diarios de consulta y publicación aparecerán cuando se registren cargos."
  },
  "{month} 每日读取和发布费用堆叠柱状图": {
    "en": "Daily read and publishing cost stacked chart for {month}",
    "ja": "{month} の日別取得・投稿費用の積み上げ棒グラフ",
    "ko": "{month} 일별 조회 및 게시 비용 누적 막대 차트",
    "es": "Gráfico de barras apiladas de costes diarios de consulta y publicación de {month}"
  },
  "{date}：读取 {read}，发布 {write}": {
    "en": "{date}: read {read}, publish {write}",
    "ja": "{date}：取得 {read}、投稿 {write}",
    "ko": "{date}: 조회 {read}, 게시 {write}",
    "es": "{date}: consulta {read}, publicación {write}"
  },
  "预算上限已更新。": {
    "en": "Budget limit updated.",
    "ja": "予算上限を更新しました。",
    "ko": "예산 한도를 업데이트했습니다.",
    "es": "Se ha actualizado el límite de presupuesto."
  },
  "请输入 0 至 999999 的金额，最多保留 6 位小数。": {
    "en": "Enter an amount from 0 to 999999 with up to 6 decimal places.",
    "ja": "0〜999999 の金額を小数点以下 6 桁以内で入力してください。",
    "ko": "0부터 999999 사이의 금액을 소수점 이하 최대 6자리로 입력하세요.",
    "es": "Introduce un importe entre 0 y 999999 con un máximo de 6 decimales."
  },
  "费用与配额": {
    "en": "Costs and quotas",
    "ja": "費用と割り当て",
    "ko": "비용 및 할당량",
    "es": "Costes y cuotas"
  },
  "账单月份（UTC）": {
    "en": "Billing month (UTC)",
    "ja": "請求月（UTC）",
    "ko": "청구 월(UTC)",
    "es": "Mes de facturación (UTC)"
  },
  "正在读取与生成费用账本…": {
    "en": "Loading read and generation costs…",
    "ja": "取得・生成費用の台帳を読み込み中…",
    "ko": "조회 및 생성 비용 장부 불러오는 중…",
    "es": "Cargando los costes de consulta y generación…"
  },
  "本月预估支出": {
    "en": "Estimated monthly spend",
    "ja": "今月の推定支出",
    "ko": "이번 달 예상 지출",
    "es": "Gasto mensual estimado"
  },
  "可用余额 {amount}": {
    "en": "Available balance {amount}",
    "ja": "利用可能残高 {amount}",
    "ko": "사용 가능 잔액 {amount}",
    "es": "Saldo disponible {amount}"
  },
  "{count} 次读取请求": {
    "en": "{count} read requests",
    "ja": "取得リクエスト {count} 件",
    "ko": "조회 요청 {count}회",
    "es": "{count} solicitudes de consulta"
  },
  "{count} 次发布请求": {
    "en": "{count} publishing requests",
    "ja": "投稿リクエスト {count} 件",
    "ko": "게시 요청 {count}회",
    "es": "{count} solicitudes de publicación"
  },
  "缓存命中率": {
    "en": "Cache hit rate",
    "ja": "キャッシュヒット率",
    "ko": "캐시 적중률",
    "es": "Tasa de aciertos de caché"
  },
  "{count} 次直接复用缓存": {
    "en": "{count} cached results reused",
    "ja": "キャッシュの再利用 {count} 回",
    "ko": "캐시 직접 재사용 {count}회",
    "es": "{count} resultados reutilizados de la caché"
  },
  "月度预算保护": {
    "en": "Monthly budget protection",
    "ja": "月間予算の保護",
    "ko": "월간 예산 보호",
    "es": "Protección del presupuesto mensual"
  },
  "调用前预留费用，达到上限后使用已保存的数据。": {
    "en": "Costs are reserved before each call. Saved data is used once the limit is reached.",
    "ja": "呼び出し前に費用を確保し、上限に達すると保存済みデータを使用します。",
    "ko": "호출 전에 비용을 예약하며 한도에 도달하면 저장된 데이터를 사용합니다.",
    "es": "Los costes se reservan antes de cada llamada. Al alcanzar el límite se usan los datos guardados."
  },
  "月度硬上限（USD）": {
    "en": "Monthly hard limit (USD)",
    "ja": "月間の上限額（USD）",
    "ko": "월간 최대 한도(USD)",
    "es": "Límite máximo mensual (USD)"
  },
  "月度预算上限": {
    "en": "Monthly budget limit",
    "ja": "月間予算上限",
    "ko": "월간 예산 한도",
    "es": "Límite de presupuesto mensual"
  },
  "保存预算": {
    "en": "Save budget",
    "ja": "予算を保存",
    "ko": "예산 저장",
    "es": "Guardar presupuesto"
  },
  "已使用及预留": {
    "en": "Spent and reserved",
    "ja": "使用済み・確保済み",
    "ko": "사용 및 예약",
    "es": "Gastado y reservado"
  },
  "当前包含 {amount} 在途预留，确认结果后结算。": {
    "en": "Includes {amount} reserved for pending requests, settled when results are confirmed.",
    "ja": "処理中のリクエスト用に確保した {amount} を含みます。結果の確認後に精算します。",
    "ko": "처리 중인 요청에 대한 예약 금액 {amount}이 포함되어 있으며 결과 확인 후 정산됩니다.",
    "es": "Incluye {amount} reservado para solicitudes pendientes, que se liquidará al confirmar los resultados."
  },
  "每日费用趋势": {
    "en": "Daily cost trend",
    "ja": "日別費用の推移",
    "ko": "일별 비용 추이",
    "es": "Tendencia de costes diarios"
  },
  "调用审计明细": {
    "en": "Request audit log",
    "ja": "リクエスト監査ログ",
    "ko": "호출 감사 내역",
    "es": "Registro de auditoría de llamadas"
  },
  "{count} 条记录": {
    "en": "{count} records",
    "ja": "{count} 件の記録",
    "ko": "기록 {count}개",
    "es": "{count} registros"
  },
  "时间": {
    "en": "Time",
    "ja": "日時",
    "ko": "시간",
    "es": "Hora"
  },
  "操作类型": {
    "en": "Operation",
    "ja": "操作の種類",
    "ko": "작업 유형",
    "es": "Operación"
  },
  "结果": {
    "en": "Result",
    "ja": "結果",
    "ko": "결과",
    "es": "Resultado"
  },
  "条目数": {
    "en": "Items",
    "ja": "件数",
    "ko": "항목 수",
    "es": "Elementos"
  },
  "预估费用": {
    "en": "Estimated cost",
    "ja": "推定費用",
    "ko": "예상 비용",
    "es": "Coste estimado"
  },
  "来源": {
    "en": "Source",
    "ja": "取得元",
    "ko": "출처",
    "es": "Origen"
  },
  "发布": {
    "en": "Publish",
    "ja": "投稿",
    "ko": "게시",
    "es": "Publicación"
  },
  "趋势": {
    "en": "Trends",
    "ja": "トレンド",
    "ko": "트렌드",
    "es": "Tendencias"
  },
  "读取": {
    "en": "Read",
    "ja": "取得",
    "ko": "조회",
    "es": "Consulta"
  },
  "缓存命中": {
    "en": "Cache hit",
    "ja": "キャッシュ使用",
    "ko": "캐시 적중",
    "es": "Acierto de caché"
  },
  "预留中": {
    "en": "Reserved",
    "ja": "確保中",
    "ko": "예약 중",
    "es": "Reservado"
  },
  "待核对": {
    "en": "Needs review",
    "ja": "要確認",
    "ko": "확인 필요",
    "es": "Pendiente de revisión"
  },
  "已释放": {
    "en": "Released",
    "ja": "解放済み",
    "ko": "해제됨",
    "es": "Liberado"
  },
  "已结算": {
    "en": "Settled",
    "ja": "精算済み",
    "ko": "정산됨",
    "es": "Liquidado"
  },
  "第 {page} / {pages} 页": {
    "en": "Page {page} of {pages}",
    "ja": "{page} / {pages} ページ",
    "ko": "{page} / {pages} 페이지",
    "es": "Página {page} de {pages}"
  },
  "上一页": {
    "en": "Previous page",
    "ja": "前のページ",
    "ko": "이전 페이지",
    "es": "Página anterior"
  },
  "下一页": {
    "en": "Next page",
    "ja": "次のページ",
    "ko": "다음 페이지",
    "es": "Página siguiente"
  },
  "本月还没有调用记录": {
    "en": "No requests this month",
    "ja": "今月の呼び出し記録はありません",
    "ko": "이번 달 호출 내역 없음",
    "es": "Sin llamadas este mes"
  },
  "查询和发布后，费用明细会出现在这里。": {
    "en": "Cost details appear here after queries and publishing.",
    "ja": "検索や投稿を行うと、ここに費用明細が表示されます。",
    "ko": "조회 및 게시 후 여기에 비용 내역이 표시됩니다.",
    "es": "Los detalles de costes aparecerán aquí después de consultar o publicar."
  },
  "X 账号授权成功。": {
    "en": "X account authorized.",
    "ja": "X アカウントを認証しました。",
    "ko": "X 계정을 인증했습니다.",
    "es": "Se ha autorizado la cuenta de X."
  },
  "你取消了 X 授权，可以重新连接。": {
    "en": "X authorization was canceled. You can reconnect.",
    "ja": "X の認証をキャンセルしました。再接続できます。",
    "ko": "X 인증을 취소했습니다. 다시 연결할 수 있습니다.",
    "es": "Se ha cancelado la autorización de X. Puedes volver a conectar."
  },
  "授权请求已失效，请重新连接 X 账号。": {
    "en": "The authorization request has expired. Reconnect your X account.",
    "ja": "認証リクエストの有効期限が切れました。X アカウントを再接続してください。",
    "ko": "인증 요청이 만료되었습니다. X 계정을 다시 연결하세요.",
    "es": "La solicitud de autorización ha caducado. Vuelve a conectar tu cuenta de X."
  },
  "管理员登录已失效，请登录后重新连接 X 账号。": {
    "en": "Your admin session has expired. Sign in and reconnect your X account.",
    "ja": "管理者セッションの有効期限が切れました。ログインして X アカウントを再接続してください。",
    "ko": "관리자 세션이 만료되었습니다. 로그인 후 X 계정을 다시 연결하세요.",
    "es": "La sesión de administrador ha caducado. Inicia sesión y vuelve a conectar tu cuenta de X."
  },
  "授权配置不完整，请检查 Client ID、Client Secret 和回调地址。": {
    "en": "Authorization settings are incomplete. Check the Client ID, Client Secret and callback URL.",
    "ja": "認証設定が不足しています。Client ID、Client Secret、コールバック URL を確認してください。",
    "ko": "인증 설정이 불완전합니다. Client ID, Client Secret 및 콜백 URL을 확인하세요.",
    "es": "La configuración de autorización está incompleta. Revisa Client ID, Client Secret y la URL de retorno."
  },
  "X 授权未完成，请核对应用配置后重试。": {
    "en": "X authorization is incomplete. Check the app settings and try again.",
    "ja": "X の認証が完了していません。アプリ設定を確認して再試行してください。",
    "ko": "X 인증이 완료되지 않았습니다. 앱 설정을 확인하고 다시 시도하세요.",
    "es": "La autorización de X no se ha completado. Revisa la configuración de la aplicación e inténtalo de nuevo."
  },
  "应用凭据已加密保存，请连接 X 账号完成授权。": {
    "en": "App credentials are encrypted and saved. Connect your X account to finish authorization.",
    "ja": "アプリの認証情報を暗号化して保存しました。X アカウントを接続して認証を完了してください。",
    "ko": "앱 인증 정보를 암호화하여 저장했습니다. X 계정을 연결하여 인증을 완료하세요.",
    "es": "Las credenciales de la aplicación se han cifrado y guardado. Conecta tu cuenta de X para completar la autorización."
  },
  "授权地址无效，请检查服务端配置。": {
    "en": "Invalid authorization URL. Check the server configuration.",
    "ja": "認証 URL が無効です。サーバー設定を確認してください。",
    "ko": "인증 URL이 유효하지 않습니다. 서버 설정을 확인하세요.",
    "es": "La URL de autorización no es válida. Revisa la configuración del servidor."
  },
  "已清除本网站保存的 X 应用凭据和授权。": {
    "en": "X app credentials and authorization saved on this site have been cleared.",
    "ja": "このサイトに保存された X アプリの認証情報と認証を削除しました。",
    "ko": "이 사이트에 저장된 X 앱 인증 정보 및 권한을 삭제했습니다.",
    "es": "Se han borrado las credenciales y la autorización de la aplicación de X guardadas en este sitio."
  },
  "地址已复制。": {
    "en": "URL copied.",
    "ja": "URL をコピーしました。",
    "ko": "URL을 복사했습니다.",
    "es": "URL copiada."
  },
  "复制未完成，请选中地址手动复制。": {
    "en": "Could not copy. Select the URL and copy it manually.",
    "ja": "コピーできませんでした。URL を選択して手動でコピーしてください。",
    "ko": "복사하지 못했습니다. URL을 선택하여 직접 복사하세요.",
    "es": "No se ha podido copiar. Selecciona la URL y cópiala manualmente."
  },
  "X 账号授权": {
    "en": "X account authorization",
    "ja": "X アカウント認証",
    "ko": "X 계정 인증",
    "es": "Autorización de cuenta de X"
  },
  "授权已失效，需要重新连接": {
    "en": "Authorization expired · Reconnect",
    "ja": "認証期限切れ · 再接続が必要",
    "ko": "인증 만료 · 재연결 필요",
    "es": "Autorización caducada · Reconectar"
  },
  "已授权 · 自动续期": {
    "en": "Authorized · Auto-renewal",
    "ja": "認証済み · 自動更新",
    "ko": "인증됨 · 자동 갱신",
    "es": "Autorizado · Renovación automática"
  },
  "应用凭据已保存 · 等待账号授权": {
    "en": "App credentials saved · Awaiting authorization",
    "ja": "アプリ認証情報は保存済み · アカウント認証待ち",
    "ko": "앱 인증 정보 저장됨 · 계정 인증 대기",
    "es": "Credenciales guardadas · Pendiente de autorización"
  },
  "正在读取 X 授权状态…": {
    "en": "Loading X authorization status…",
    "ja": "X の認証状態を読み込み中…",
    "ko": "X 인증 상태 불러오는 중…",
    "es": "Cargando el estado de autorización de X…"
  },
  "X 开发者控制台": {
    "en": "X Developer Console",
    "ja": "X 開発者コンソール",
    "ko": "X 개발자 콘솔",
    "es": "Consola de desarrolladores de X"
  },
  "选择 Web app, automated app or bot，填写地址并保存 Client ID、Client Secret。": {
    "en": "Select Web app, automated app or bot, enter the URLs, and save the Client ID and Client Secret.",
    "ja": "Web app, automated app or bot を選び、URL を入力して Client ID と Client Secret を保存してください。",
    "ko": "Web app, automated app or bot을 선택하고 URL을 입력한 다음 Client ID와 Client Secret을 저장하세요.",
    "es": "Selecciona Web app, automated app or bot, introduce las URL y guarda Client ID y Client Secret."
  },
  "服务端尚未配置回调地址": {
    "en": "Callback URL is not configured on the server",
    "ja": "サーバーにコールバック URL が未設定",
    "ko": "서버에 콜백 URL이 설정되지 않음",
    "es": "La URL de retorno no está configurada en el servidor"
  },
  "复制回调地址": {
    "en": "Copy callback URL",
    "ja": "コールバック URL をコピー",
    "ko": "콜백 URL 복사",
    "es": "Copiar URL de retorno"
  },
  "复制网站地址": {
    "en": "Copy website URL",
    "ja": "Web サイト URL をコピー",
    "ko": "웹사이트 URL 복사",
    "es": "Copiar URL del sitio web"
  },
  "复制": {
    "en": "Copy",
    "ja": "コピー",
    "ko": "복사",
    "es": "Copiar"
  },
  "X 授权暂不可用，请在部署环境配置主密钥和 OAuth 2.0 回调地址。": {
    "en": "X authorization is unavailable. Configure the master key and OAuth 2.0 callback URL in the deployment environment.",
    "ja": "X の認証は利用できません。実行環境にマスターキーと OAuth 2.0 コールバック URL を設定してください。",
    "ko": "X 인증을 사용할 수 없습니다. 배포 환경에 마스터 키와 OAuth 2.0 콜백 URL을 설정하세요.",
    "es": "La autorización de X no está disponible. Configura la clave maestra y la URL de retorno de OAuth 2.0 en el entorno de despliegue."
  },
  "X 授权已失效，请点击连接按钮重新授权。": {
    "en": "X authorization has expired. Click Connect to authorize again.",
    "ja": "X の認証の有効期限が切れました。接続ボタンから再認証してください。",
    "ko": "X 인증이 만료되었습니다. 연결 버튼을 눌러 다시 인증하세요.",
    "es": "La autorización de X ha caducado. Pulsa Conectar para autorizar de nuevo."
  },
  "应用凭据": {
    "en": "App credentials",
    "ja": "アプリの認証情報",
    "ko": "앱 인증 정보",
    "es": "Credenciales de la aplicación"
  },
  "••••••••（已保存）": {
    "en": "•••••••• (saved)",
    "ja": "••••••••（保存済み）",
    "ko": "•••••••• (저장됨)",
    "es": "•••••••• (guardado)"
  },
  "输入 Client ID": {
    "en": "Enter Client ID",
    "ja": "Client ID を入力",
    "ko": "Client ID 입력",
    "es": "Introduce Client ID"
  },
  "输入 Client Secret": {
    "en": "Enter Client Secret",
    "ja": "Client Secret を入力",
    "ko": "Client Secret 입력",
    "es": "Introduce Client Secret"
  },
  "正在保存…": {
    "en": "Saving…",
    "ja": "保存中…",
    "ko": "저장 중…",
    "es": "Guardando…"
  },
  "加密保存应用凭据": {
    "en": "Encrypt and save app credentials",
    "ja": "アプリ認証情報を暗号化して保存",
    "ko": "앱 인증 정보 암호화 저장",
    "es": "Cifrar y guardar credenciales de la aplicación"
  },
  "已保存内容以脱敏占位显示。留空保留原值，替换时需填写完整 Client ID 和 Client Secret，并重新授权。": {
    "en": "Saved values are masked. Leave blank to keep them. To replace them, enter the complete Client ID and Client Secret, then authorize again.",
    "ja": "保存済みの値はマスク表示されます。空欄なら保持されます。置き換えるには Client ID と Client Secret をすべて入力し、再認証してください。",
    "ko": "저장된 값은 마스킹됩니다. 비워 두면 유지됩니다. 교체하려면 전체 Client ID와 Client Secret을 입력하고 다시 인증하세요.",
    "es": "Los valores guardados aparecen ocultos. Déjalos en blanco para conservarlos. Para sustituirlos, introduce Client ID y Client Secret completos y vuelve a autorizar."
  },
  "Client ID 和 Client Secret 加密保存后，连接 X 账号完成授权。": {
    "en": "After encrypting and saving the Client ID and Client Secret, connect your X account to complete authorization.",
    "ja": "Client ID と Client Secret を暗号化して保存した後、X アカウントを接続して認証を完了してください。",
    "ko": "Client ID와 Client Secret을 암호화하여 저장한 후 X 계정을 연결하여 인증을 완료하세요.",
    "es": "Tras cifrar y guardar Client ID y Client Secret, conecta tu cuenta de X para completar la autorización."
  },
  "正在跳转…": {
    "en": "Redirecting…",
    "ja": "移動中…",
    "ko": "이동 중…",
    "es": "Redirigiendo…"
  },
  "重新连接 X 账号": {
    "en": "Reconnect X account",
    "ja": "X アカウントを再接続",
    "ko": "X 계정 다시 연결",
    "es": "Volver a conectar cuenta de X"
  },
  "连接 X 账号": {
    "en": "Connect X account",
    "ja": "X アカウントを接続",
    "ko": "X 계정 연결",
    "es": "Conectar cuenta de X"
  },
  "清除应用与授权": {
    "en": "Clear app credentials and authorization",
    "ja": "アプリ認証情報と認証を削除",
    "ko": "앱 인증 정보 및 권한 삭제",
    "es": "Borrar credenciales y autorización"
  },
  "授权后使用该 X 账号发布。令牌过期时自动续期，授权失效后需要重新连接。": {
    "en": "Posts use this X account after authorization. Expired tokens renew automatically. Reconnect if authorization expires.",
    "ja": "認証後はこの X アカウントで投稿します。トークンは期限切れ時に自動更新され、認証が失効した場合は再接続が必要です。",
    "ko": "인증 후 이 X 계정으로 게시합니다. 토큰은 만료 시 자동 갱신되며 인증이 만료되면 다시 연결해야 합니다.",
    "es": "Tras la autorización se publica con esta cuenta de X. Los tokens se renuevan automáticamente al caducar. Vuelve a conectar si caduca la autorización."
  },
  "确认清除本网站保存的应用凭据和账号授权？再次使用时需要重新保存并授权。": {
    "en": "Clear app credentials and account authorization saved on this site? You will need to save them and authorize again.",
    "ja": "このサイトに保存されたアプリの認証情報とアカウント認証を削除しますか？再利用時は保存と認証をやり直す必要があります。",
    "ko": "이 사이트에 저장된 앱 인증 정보와 계정 권한을 삭제할까요? 다시 사용하려면 저장 및 인증을 다시 해야 합니다.",
    "es": "¿Borrar las credenciales y la autorización guardadas en este sitio? Tendrás que guardarlas y autorizar de nuevo."
  },
  "确认清除授权": {
    "en": "Confirm authorization removal",
    "ja": "認証の削除を確認",
    "ko": "권한 삭제 확인",
    "es": "Confirmar eliminación de autorización"
  },
  "输入 API Key": {
    "en": "Enter API Key",
    "ja": "API Key を入力",
    "ko": "API Key 입력",
    "es": "Introduce API Key"
  },
  "AI 模型配置已保存。": {
    "en": "AI model settings saved.",
    "ja": "AI モデル設定を保存しました。",
    "ko": "AI 모델 설정을 저장했습니다.",
    "es": "Se ha guardado la configuración del modelo de IA."
  },
  "已读取模型列表，可选择或手动填写。": {
    "en": "Model list loaded. Select a model or enter one manually.",
    "ja": "モデル一覧を取得しました。選択または手入力できます。",
    "ko": "모델 목록을 불러왔습니다. 선택하거나 직접 입력할 수 있습니다.",
    "es": "Se ha cargado la lista de modelos. Selecciona uno o introdúcelo manualmente."
  },
  "接口没有返回模型列表，请手动填写模型名称。": {
    "en": "The API returned no model list. Enter the model name manually.",
    "ja": "API からモデル一覧が返されませんでした。モデル名を手入力してください。",
    "ko": "API가 모델 목록을 반환하지 않았습니다. 모델 이름을 직접 입력하세요.",
    "es": "La API no ha devuelto una lista de modelos. Introduce el nombre del modelo manualmente."
  },
  "测试生成完成，未发布。": {
    "en": "Test generation complete. Nothing was published.",
    "ja": "テスト生成が完了しました。投稿はしていません。",
    "ko": "테스트 생성을 완료했습니다. 게시하지 않았습니다.",
    "es": "La generación de prueba ha terminado. No se ha publicado nada."
  },
  "清除 AI 模型凭据？后续任务需要重新配置模型才能执行。": {
    "en": "Clear AI model credentials? The model must be configured again before future tasks can run.",
    "ja": "AI モデルの認証情報を削除しますか？以降のタスクを実行するにはモデルの再設定が必要です。",
    "ko": "AI 모델 인증 정보를 삭제할까요? 이후 작업을 실행하려면 모델을 다시 설정해야 합니다.",
    "es": "¿Borrar las credenciales del modelo de IA? Tendrás que volver a configurar el modelo para ejecutar tareas futuras."
  },
  "AI 模型凭据已清除。": {
    "en": "AI model credentials cleared.",
    "ja": "AI モデルの認証情報を削除しました。",
    "ko": "AI 모델 인증 정보를 삭제했습니다.",
    "es": "Se han borrado las credenciales del modelo de IA."
  },
  "已配置": {
    "en": "Configured",
    "ja": "設定済み",
    "ko": "설정됨",
    "es": "Configurado"
  },
  "尚未完成配置": {
    "en": "Setup incomplete",
    "ja": "設定未完了",
    "ko": "설정 미완료",
    "es": "Configuración incompleta"
  },
  "正在读取 AI 模型配置…": {
    "en": "Loading AI model settings…",
    "ja": "AI モデル設定を読み込み中…",
    "ko": "AI 모델 설정 불러오는 중…",
    "es": "Cargando la configuración del modelo de IA…"
  },
  "接口类型": {
    "en": "API type",
    "ja": "API の種類",
    "ko": "API 유형",
    "es": "Tipo de API"
  },
  "OpenAI 兼容接口": {
    "en": "OpenAI-compatible API",
    "ja": "OpenAI 互換 API",
    "ko": "OpenAI 호환 API",
    "es": "API compatible con OpenAI"
  },
  "留空保留已保存的 Key。可先保存接口与 Key，再获取模型列表。": {
    "en": "Leave blank to keep the saved key. Save the endpoint and key before fetching the model list.",
    "ja": "空欄なら保存済みのキーを保持します。API とキーを保存してからモデル一覧を取得できます。",
    "ko": "비워 두면 저장된 키를 유지합니다. API와 키를 먼저 저장한 후 모델 목록을 가져올 수 있습니다.",
    "es": "Déjalo en blanco para conservar la clave guardada. Guarda el endpoint y la clave antes de obtener la lista de modelos."
  },
  "模型名称": {
    "en": "Model name",
    "ja": "モデル名",
    "ko": "모델 이름",
    "es": "Nombre del modelo"
  },
  "选择或手动填写模型名称": {
    "en": "Select or enter a model name",
    "ja": "モデル名を選択または入力",
    "ko": "모델 이름 선택 또는 직접 입력",
    "es": "Selecciona o introduce un nombre de modelo"
  },
  "默认写作提示词": {
    "en": "Default writing prompt",
    "ja": "既定の執筆プロンプト",
    "ko": "기본 글쓰기 프롬프트",
    "es": "Instrucciones de escritura predeterminadas"
  },
  "计划中的内容提示词会与这套写作要求一起使用。": {
    "en": "Plan prompts are used together with these writing instructions.",
    "ja": "プランのコンテンツプロンプトは、この執筆指示と組み合わせて使用されます。",
    "ko": "계획의 콘텐츠 프롬프트는 이 글쓰기 지침과 함께 사용됩니다.",
    "es": "Las instrucciones de contenido del plan se usan junto con estas indicaciones de escritura."
  },
  "高级设置": {
    "en": "Advanced settings",
    "ja": "詳細設定",
    "ko": "고급 설정",
    "es": "Configuración avanzada"
  },
  "温度": {
    "en": "Temperature",
    "ja": "温度",
    "ko": "온도",
    "es": "Temperatura"
  },
  "最大输出 Token": {
    "en": "Maximum output tokens",
    "ja": "最大出力トークン数",
    "ko": "최대 출력 토큰",
    "es": "Máximo de tokens de salida"
  },
  "单次生成费用估算（USD）": {
    "en": "Estimated cost per generation (USD)",
    "ja": "生成 1 回あたりの推定費用（USD）",
    "ko": "생성 1회당 예상 비용(USD)",
    "es": "Coste estimado por generación (USD)"
  },
  "AI 单次调用费用估算": {
    "en": "Estimated cost per AI call",
    "ja": "AI 呼び出し 1 回あたりの推定費用",
    "ko": "AI 호출 1회당 예상 비용",
    "es": "Coste estimado por llamada de IA"
  },
  "用于现有总预算的调用前预留，不是新的费用上限。": {
    "en": "Used to reserve costs against the existing total budget before calls. This is not a separate spending limit.",
    "ja": "既存の合計予算から呼び出し前に費用を確保するための値です。別の費用上限ではありません。",
    "ko": "호출 전에 기존 총예산에서 비용을 예약하는 데 사용됩니다. 별도 비용 한도가 아닙니다.",
    "es": "Se usa para reservar costes del presupuesto total antes de las llamadas. No es un límite de gasto independiente."
  },
  "保存模型配置": {
    "en": "Save model settings",
    "ja": "モデル設定を保存",
    "ko": "모델 설정 저장",
    "es": "Guardar configuración del modelo"
  },
  "保存凭据需要先配置服务端主密钥。": {
    "en": "Configure the server master key before saving credentials.",
    "ja": "認証情報を保存する前にサーバーのマスターキーを設定してください。",
    "ko": "인증 정보를 저장하기 전에 서버 마스터 키를 설정하세요.",
    "es": "Configura la clave maestra del servidor antes de guardar credenciales."
  },
  "正在获取…": {
    "en": "Fetching…",
    "ja": "取得中…",
    "ko": "가져오는 중…",
    "es": "Obteniendo…"
  },
  "获取模型列表": {
    "en": "Fetch model list",
    "ja": "モデル一覧を取得",
    "ko": "모델 목록 가져오기",
    "es": "Obtener lista de modelos"
  },
  "正在生成…": {
    "en": "Generating…",
    "ja": "生成中…",
    "ko": "생성 중…",
    "es": "Generando…"
  },
  "测试生成": {
    "en": "Test generation",
    "ja": "生成をテスト",
    "ko": "생성 테스트",
    "es": "Probar generación"
  },
  "清除模型凭据": {
    "en": "Clear model credentials",
    "ja": "モデルの認証情報を削除",
    "ko": "모델 인증 정보 삭제",
    "es": "Borrar credenciales del modelo"
  },
  "测试使用已保存的配置，实际调用计入现有总预算。": {
    "en": "Tests use saved settings. Actual calls count toward the existing total budget.",
    "ja": "テストは保存済みの設定を使用し、実際の呼び出し費用は既存の合計予算に計上されます。",
    "ko": "테스트는 저장된 설정을 사용하며 실제 호출 비용은 기존 총예산에 포함됩니다.",
    "es": "Las pruebas usan la configuración guardada. Las llamadas reales se cargan al presupuesto total existente."
  },
  "检索服务已保存并设为当前服务。": {
    "en": "Search service saved and set as active.",
    "ja": "検索サービスを保存し、現在のサービスに設定しました。",
    "ko": "검색 서비스를 저장하고 현재 서비스로 설정했습니다.",
    "es": "El servicio de búsqueda se ha guardado y activado."
  },
  "检索完成，找到 {count} 条资料。": {
    "en": "Search complete. Found {count} sources.",
    "ja": "検索が完了しました。資料が {count} 件見つかりました。",
    "ko": "검색을 완료했습니다. 자료 {count}개를 찾았습니다.",
    "es": "Búsqueda completada. Se han encontrado {count} fuentes."
  },
  "清除 {name} 的检索凭据？": {
    "en": "Clear search credentials for {name}?",
    "ja": "{name} の検索認証情報を削除しますか？",
    "ko": "{name}의 검색 인증 정보를 삭제할까요?",
    "es": "¿Borrar las credenciales de búsqueda de {name}?"
  },
  "所选检索服务的凭据已清除。": {
    "en": "Credentials for the selected search service cleared.",
    "ja": "選択した検索サービスの認証情報を削除しました。",
    "ko": "선택한 검색 서비스의 인증 정보를 삭제했습니다.",
    "es": "Se han borrado las credenciales del servicio de búsqueda seleccionado."
  },
  "网络检索": {
    "en": "Web search",
    "ja": "Web 検索",
    "ko": "웹 검색",
    "es": "Búsqueda web"
  },
  "当前服务已配置": {
    "en": "Active service configured",
    "ja": "現在のサービスは設定済み",
    "ko": "현재 서비스 설정됨",
    "es": "Servicio activo configurado"
  },
  "已保存，待切换": {
    "en": "Saved · Not active",
    "ja": "保存済み · 切り替え待ち",
    "ko": "저장됨 · 전환 대기",
    "es": "Guardado · Pendiente de activar"
  },
  "正在读取检索配置…": {
    "en": "Loading search settings…",
    "ja": "検索設定を読み込み中…",
    "ko": "검색 설정 불러오는 중…",
    "es": "Cargando la configuración de búsqueda…"
  },
  "检索服务": {
    "en": "Search service",
    "ja": "検索サービス",
    "ko": "검색 서비스",
    "es": "Servicio de búsqueda"
  },
  "每个服务独立保存凭据，点击保存后切换当前检索服务。": {
    "en": "Each service stores its credentials separately. Save to make the selected service active.",
    "ja": "認証情報はサービスごとに保存されます。保存すると、選択した検索サービスに切り替わります。",
    "ko": "각 서비스의 인증 정보는 별도로 저장됩니다. 저장하면 선택한 검색 서비스로 전환됩니다.",
    "es": "Cada servicio guarda sus credenciales por separado. Guarda para activar el servicio seleccionado."
  },
  "检索 Base URL": {
    "en": "Search Base URL",
    "ja": "検索 Base URL",
    "ko": "검색 Base URL",
    "es": "URL base de búsqueda"
  },
  "检索 API Key": {
    "en": "Search API Key",
    "ja": "検索 API Key",
    "ko": "검색 API Key",
    "es": "API Key de búsqueda"
  },
  "留空保留该服务已保存的 Key。": {
    "en": "Leave blank to keep this service's saved key.",
    "ja": "空欄ならこのサービスの保存済みキーを保持します。",
    "ko": "비워 두면 이 서비스에 저장된 키를 유지합니다.",
    "es": "Déjalo en blanco para conservar la clave guardada de este servicio."
  },
  "每次检索结果数": {
    "en": "Results per search",
    "ja": "検索ごとの結果数",
    "ko": "검색당 결과 수",
    "es": "Resultados por búsqueda"
  },
  "调用费用估算": {
    "en": "Estimated request cost",
    "ja": "呼び出し費用の見積もり",
    "ko": "예상 호출 비용",
    "es": "Coste estimado de llamada"
  },
  "单次检索费用估算（USD）": {
    "en": "Estimated cost per search (USD)",
    "ja": "検索 1 回あたりの推定費用（USD）",
    "ko": "검색 1회당 예상 비용(USD)",
    "es": "Coste estimado por búsqueda (USD)"
  },
  "检索单次调用费用估算": {
    "en": "Estimated cost per search call",
    "ja": "検索呼び出し 1 回あたりの推定費用",
    "ko": "검색 호출 1회당 예상 비용",
    "es": "Coste estimado por llamada de búsqueda"
  },
  "用于现有总预算的调用前预留，不增加独立限额。": {
    "en": "Used to reserve costs against the existing total budget before calls, with no separate limit.",
    "ja": "既存の合計予算から呼び出し前に費用を確保するための値です。個別の上限は追加されません。",
    "ko": "호출 전에 기존 총예산에서 비용을 예약하며 별도 한도는 추가되지 않습니다.",
    "es": "Se usa para reservar costes del presupuesto total antes de las llamadas, sin añadir un límite independiente."
  },
  "保存检索配置": {
    "en": "Save search settings",
    "ja": "検索設定を保存",
    "ko": "검색 설정 저장",
    "es": "Guardar configuración de búsqueda"
  },
  "清除检索凭据": {
    "en": "Clear search credentials",
    "ja": "検索認証情報を削除",
    "ko": "검색 인증 정보 삭제",
    "es": "Borrar credenciales de búsqueda"
  },
  "测试关键词": {
    "en": "Test keywords",
    "ja": "テスト用キーワード",
    "ko": "테스트 키워드",
    "es": "Palabras clave de prueba"
  },
  "输入要检索的内容": {
    "en": "Enter a search query",
    "ja": "検索内容を入力",
    "ko": "검색할 내용 입력",
    "es": "Introduce una consulta de búsqueda"
  },
  "正在检索…": {
    "en": "Searching…",
    "ja": "検索中…",
    "ko": "검색 중…",
    "es": "Buscando…"
  },
  "测试检索": {
    "en": "Test search",
    "ja": "検索をテスト",
    "ko": "검색 테스트",
    "es": "Probar búsqueda"
  },
  "测试使用已保存的服务，实际调用计入现有总预算。": {
    "en": "Tests use the saved service. Actual calls count toward the existing total budget.",
    "ja": "テストは保存済みのサービスを使用し、実際の呼び出し費用は既存の合計予算に計上されます。",
    "ko": "테스트는 저장된 서비스를 사용하며 실제 호출 비용은 기존 총예산에 포함됩니다.",
    "es": "Las pruebas usan el servicio guardado. Las llamadas reales se cargan al presupuesto total existente."
  },
  "先保存所选服务，再测试检索。": {
    "en": "Save the selected service before testing search.",
    "ja": "選択したサービスを保存してから検索をテストしてください。",
    "ko": "선택한 서비스를 저장한 후 검색을 테스트하세요.",
    "es": "Guarda el servicio seleccionado antes de probar la búsqueda."
  },
  "读取服务连接已验证。": {
    "en": "Read service connection verified.",
    "ja": "取得サービスの接続を確認しました。",
    "ko": "조회 서비스 연결을 확인했습니다.",
    "es": "Se ha verificado la conexión con el servicio de consulta."
  },
  "已验证连接：@{handle}": {
    "en": "Connection verified: @{handle}",
    "ja": "接続を確認しました：@{handle}",
    "ko": "연결 확인됨: @{handle}",
    "es": "Conexión verificada: @{handle}"
  },
  "当前为 Mock 模式，未向真实服务发起验证。": {
    "en": "Mock mode is active. No verification request was sent to the live service.",
    "ja": "Mock モードです。実際のサービスには接続確認を送信していません。",
    "ko": "Mock 모드입니다. 실제 서비스에 연결 확인 요청을 보내지 않았습니다.",
    "es": "El modo Mock está activo. No se ha enviado ninguna solicitud de verificación al servicio real."
  }
} satisfies TranslationEntries;
