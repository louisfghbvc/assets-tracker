export type CatalogMarket = 'TW' | 'US' | 'Crypto' | 'Index';

export interface BilingualStockEntry {
    symbol: string;
    nameEn: string;
    nameZh: string;
    aliases?: readonly string[];
    market: CatalogMarket;
    type: 'stock' | 'crypto' | 'index';
}

export const BILINGUAL_STOCK_CATALOG: readonly BilingualStockEntry[] = [
    // --- Global Indices ---
    { symbol: '^TWII', nameEn: 'TAIEX', nameZh: '台灣加權指數', aliases: ['加權指數', '台股大盤', '大盤', 'taiwan weighted'], market: 'Index', type: 'index' },
    { symbol: '^GSPC', nameEn: 'S&P 500', nameZh: '標普500指數', aliases: ['標普500', '標普', 'sp500', 'spx', '标普500', '标普'], market: 'Index', type: 'index' },
    { symbol: '^IXIC', nameEn: 'NASDAQ Composite', nameZh: '那斯達克綜合指數', aliases: ['那斯達克', '納斯達克', '纳斯达克', 'nasdaq'], market: 'Index', type: 'index' },
    { symbol: '^NDX', nameEn: 'NASDAQ 100', nameZh: '那斯達克100指數', aliases: ['那指100', '納指100', '纳指100', 'ndx'], market: 'Index', type: 'index' },
    { symbol: '^DJI', nameEn: 'Dow Jones', nameZh: '道瓊工業指數', aliases: ['道瓊', '道琼', '道瓊斯', 'dow'], market: 'Index', type: 'index' },
    { symbol: '^SOX', nameEn: 'PHLX Semiconductor', nameZh: '費城半導體指數', aliases: ['費半', '費城半導體', '费半', '费城半导体', 'sox'], market: 'Index', type: 'index' },
    { symbol: '^VIX', nameEn: 'CBOE Volatility Index', nameZh: '恐慌指數', aliases: ['波動率指數', '恐慌', 'vix'], market: 'Index', type: 'index' },
    { symbol: '^N225', nameEn: 'Nikkei 225', nameZh: '日經225指數', aliases: ['日經', '日经', 'nikkei'], market: 'Index', type: 'index' },
    { symbol: '^HSI', nameEn: 'Hang Seng Index', nameZh: '恆生指數', aliases: ['恆生', '恒生', '港股大盤'], market: 'Index', type: 'index' },

    // --- Popular US Mega-Cap & Tech / AI ---
    { symbol: 'NVDA', nameEn: 'NVIDIA', nameZh: '輝達', aliases: ['英偉達', '英伟达', '辉达', '黃仁勳', '老黃', 'nvidia corp'], market: 'US', type: 'stock' },
    { symbol: 'AAPL', nameEn: 'Apple', nameZh: '蘋果', aliases: ['苹果', 'apple inc'], market: 'US', type: 'stock' },
    { symbol: 'MSFT', nameEn: 'Microsoft', nameZh: '微軟', aliases: ['微软', 'microsoft corp'], market: 'US', type: 'stock' },
    { symbol: 'GOOGL', nameEn: 'Alphabet (Google)', nameZh: '谷歌', aliases: ['google', 'alphabet', '谷歌A', '字母表'], market: 'US', type: 'stock' },
    { symbol: 'GOOG', nameEn: 'Alphabet Class C', nameZh: '谷歌C', aliases: ['google c', 'alphabet c', '谷歌'], market: 'US', type: 'stock' },
    { symbol: 'AMZN', nameEn: 'Amazon', nameZh: '亞馬遜', aliases: ['亚马逊', 'amazon.com'], market: 'US', type: 'stock' },
    { symbol: 'META', nameEn: 'Meta Platforms', nameZh: '臉書', aliases: ['meta', 'facebook', '脸书', '祖克柏'], market: 'US', type: 'stock' },
    { symbol: 'TSLA', nameEn: 'Tesla', nameZh: '特斯拉', aliases: ['馬斯克', 'tesla inc'], market: 'US', type: 'stock' },
    { symbol: 'AVGO', nameEn: 'Broadcom', nameZh: '博通', aliases: ['broadcom inc'], market: 'US', type: 'stock' },
    { symbol: 'TSM', nameEn: 'TSMC ADR', nameZh: '台積電ADR', aliases: ['台積電', '台积电', 'tsmc', 'taiwan semiconductor'], market: 'US', type: 'stock' },
    { symbol: 'AMD', nameEn: 'AMD', nameZh: '超微', aliases: ['超微半導體', '蘇媽', 'advanced micro devices'], market: 'US', type: 'stock' },
    { symbol: 'INTC', nameEn: 'Intel', nameZh: '英特爾', aliases: ['英特尔', 'intel corp'], market: 'US', type: 'stock' },
    { symbol: 'QCOM', nameEn: 'Qualcomm', nameZh: '高通', aliases: ['qualcomm inc'], market: 'US', type: 'stock' },
    { symbol: 'MU', nameEn: 'Micron Technology', nameZh: '美光', aliases: ['美光科技', 'micron'], market: 'US', type: 'stock' },
    { symbol: 'ARM', nameEn: 'Arm Holdings', nameZh: '安謀', aliases: ['安谋', 'arm'], market: 'US', type: 'stock' },
    { symbol: 'ASML', nameEn: 'ASML Holding', nameZh: '艾司摩爾', aliases: ['阿斯麥', '阿斯麦', 'asml'], market: 'US', type: 'stock' },
    { symbol: 'TXN', nameEn: 'Texas Instruments', nameZh: '德州儀器', aliases: ['德儀', '德州仪器'], market: 'US', type: 'stock' },
    { symbol: 'ADI', nameEn: 'Analog Devices', nameZh: '亞德諾', aliases: ['亚德诺'], market: 'US', type: 'stock' },
    { symbol: 'AMAT', nameEn: 'Applied Materials', nameZh: '應用材料', aliases: ['應材', '应用材料'], market: 'US', type: 'stock' },
    { symbol: 'LRCX', nameEn: 'Lam Research', nameZh: '科林研發', aliases: ['泛林', '科林研发'], market: 'US', type: 'stock' },
    { symbol: 'KLAC', nameEn: 'KLA Corporation', nameZh: '科磊', aliases: ['kla'], market: 'US', type: 'stock' },
    { symbol: 'MRVL', nameEn: 'Marvell Technology', nameZh: '邁威爾', aliases: ['邁威爾科技', '迈威尔', 'marvell'], market: 'US', type: 'stock' },
    { symbol: 'SMCI', nameEn: 'Super Micro Computer', nameZh: '美超微', aliases: ['超微電腦', 'supermicro'], market: 'US', type: 'stock' },
    { symbol: 'SNPS', nameEn: 'Synopsys', nameZh: '新思科技', aliases: ['新思'], market: 'US', type: 'stock' },
    { symbol: 'CDNS', nameEn: 'Cadence Design', nameZh: '益華電腦', aliases: ['益华电脑', 'cadence'], market: 'US', type: 'stock' },
    { symbol: 'ORCL', nameEn: 'Oracle', nameZh: '甲骨文', aliases: ['oracle corp'], market: 'US', type: 'stock' },
    { symbol: 'CRM', nameEn: 'Salesforce', nameZh: '賽富時', aliases: ['赛富时'], market: 'US', type: 'stock' },
    { symbol: 'ADBE', nameEn: 'Adobe', nameZh: '奧多比', aliases: ['奥多比', 'adobe inc'], market: 'US', type: 'stock' },
    { symbol: 'PLTR', nameEn: 'Palantir', nameZh: '帕蘭泰爾', aliases: ['帕兰泰尔', '大數據', 'palantir technologies'], market: 'US', type: 'stock' },
    { symbol: 'NFLX', nameEn: 'Netflix', nameZh: '網飛', aliases: ['奈飛', '网飞', 'netflix inc'], market: 'US', type: 'stock' },
    { symbol: 'NOW', nameEn: 'ServiceNow', nameZh: 'ServiceNow', aliases: ['服務現'], market: 'US', type: 'stock' },
    { symbol: 'CRWD', nameEn: 'CrowdStrike', nameZh: 'CrowdStrike', aliases: ['資安'], market: 'US', type: 'stock' },
    { symbol: 'PANW', nameEn: 'Palo Alto Networks', nameZh: '派拓網路', aliases: ['派拓'], market: 'US', type: 'stock' },
    { symbol: 'SNOW', nameEn: 'Snowflake', nameZh: '雪花', aliases: ['snowflake inc'], market: 'US', type: 'stock' },
    { symbol: 'SHOP', nameEn: 'Shopify', nameZh: 'Shopify', aliases: ['電商'], market: 'US', type: 'stock' },
    { symbol: 'UBER', nameEn: 'Uber Technologies', nameZh: '優步', aliases: ['优步', 'uber'], market: 'US', type: 'stock' },
    { symbol: 'ABNB', nameEn: 'Airbnb', nameZh: '愛彼迎', aliases: ['爱彼迎'], market: 'US', type: 'stock' },
    { symbol: 'DELL', nameEn: 'Dell Technologies', nameZh: '戴爾', aliases: ['戴尔'], market: 'US', type: 'stock' },
    { symbol: 'IBM', nameEn: 'IBM', nameZh: 'IBM', aliases: ['國際商業機器'], market: 'US', type: 'stock' },
    { symbol: 'CSCO', nameEn: 'Cisco Systems', nameZh: '思科', aliases: ['cisco'], market: 'US', type: 'stock' },
    { symbol: 'APP', nameEn: 'AppLovin', nameZh: 'AppLovin', aliases: ['愛普羅文'], market: 'US', type: 'stock' },
    { symbol: 'RDDT', nameEn: 'Reddit', nameZh: 'Reddit', aliases: ['紅迪'], market: 'US', type: 'stock' },
    { symbol: 'IONQ', nameEn: 'IonQ', nameZh: 'IonQ量子', aliases: ['量子電腦', '量子'], market: 'US', type: 'stock' },
    { symbol: 'OKLO', nameEn: 'Oklo', nameZh: 'Oklo核電', aliases: ['核能', '小型核反應爐'], market: 'US', type: 'stock' },
    { symbol: 'RKLB', nameEn: 'Rocket Lab', nameZh: '火箭實驗室', aliases: ['太空', '火箭'], market: 'US', type: 'stock' },
    { symbol: 'ASTS', nameEn: 'AST SpaceMobile', nameZh: 'AST太空', aliases: ['衛星通訊'], market: 'US', type: 'stock' },
    { symbol: 'ON', nameEn: 'ON Semiconductor', nameZh: '安森美', aliases: ['onsemi'], market: 'US', type: 'stock' },
    { symbol: 'NXPI', nameEn: 'NXP Semiconductors', nameZh: '恩智浦', aliases: ['nxp'], market: 'US', type: 'stock' },
    { symbol: 'UMC', nameEn: 'UMC ADR', nameZh: '聯電ADR', aliases: ['聯電', '联电'], market: 'US', type: 'stock' },
    { symbol: 'ASX', nameEn: 'ASE Technology ADR', nameZh: '日月光ADR', aliases: ['日月光'], market: 'US', type: 'stock' },

    // --- Crypto-linked, Finance, Consumer, Healthcare & Energy (US) ---
    { symbol: 'MSTR', nameEn: 'Strategy (MicroStrategy)', nameZh: '微策略', aliases: ['microstrategy', 'strategy', '微策略'], market: 'US', type: 'stock' },
    { symbol: 'COIN', nameEn: 'Coinbase', nameZh: 'Coinbase交易所', aliases: ['coinbase global', '幣安美股'], market: 'US', type: 'stock' },
    { symbol: 'HOOD', nameEn: 'Robinhood', nameZh: '羅賓漢', aliases: ['罗宾汉'], market: 'US', type: 'stock' },
    { symbol: 'SOFI', nameEn: 'SoFi Technologies', nameZh: 'SoFi', aliases: ['索菲'], market: 'US', type: 'stock' },
    { symbol: 'BRK-B', nameEn: 'Berkshire Hathaway B', nameZh: '波克夏B', aliases: ['波克夏', '巴菲特', '伯克希爾', '伯克希尔', 'brkb', 'brk.b'], market: 'US', type: 'stock' },
    { symbol: 'JPM', nameEn: 'JPMorgan Chase', nameZh: '摩根大通', aliases: ['小摩', 'jpmorgan'], market: 'US', type: 'stock' },
    { symbol: 'GS', nameEn: 'Goldman Sachs', nameZh: '高盛', aliases: ['goldman'], market: 'US', type: 'stock' },
    { symbol: 'MS', nameEn: 'Morgan Stanley', nameZh: '摩根士丹利', aliases: ['大摩'], market: 'US', type: 'stock' },
    { symbol: 'BAC', nameEn: 'Bank of America', nameZh: '美國銀行', aliases: ['美銀', '美国银行'], market: 'US', type: 'stock' },
    { symbol: 'V', nameEn: 'Visa', nameZh: '威士卡', aliases: ['visa inc'], market: 'US', type: 'stock' },
    { symbol: 'MA', nameEn: 'Mastercard', nameZh: '萬事達卡', aliases: ['万事达', 'mastercard inc'], market: 'US', type: 'stock' },
    { symbol: 'PYPL', nameEn: 'PayPal', nameZh: 'PayPal貝寶', aliases: ['貝寶', '贝宝'], market: 'US', type: 'stock' },
    { symbol: 'COST', nameEn: 'Costco', nameZh: '好市多', aliases: ['開市客', '开市客'], market: 'US', type: 'stock' },
    { symbol: 'WMT', nameEn: 'Walmart', nameZh: '沃爾瑪', aliases: ['沃尔玛'], market: 'US', type: 'stock' },
    { symbol: 'KO', nameEn: 'Coca-Cola', nameZh: '可口可樂', aliases: ['可乐', '可口可乐'], market: 'US', type: 'stock' },
    { symbol: 'PEP', nameEn: 'PepsiCo', nameZh: '百事可樂', aliases: ['百事'], market: 'US', type: 'stock' },
    { symbol: 'MCD', nameEn: 'McDonald\'s', nameZh: '麥當勞', aliases: ['麦当劳', 'mcdonalds'], market: 'US', type: 'stock' },
    { symbol: 'SBUX', nameEn: 'Starbucks', nameZh: '星巴克', aliases: ['starbucks'], market: 'US', type: 'stock' },
    { symbol: 'NKE', nameEn: 'Nike', nameZh: '耐吉', aliases: ['耐克'], market: 'US', type: 'stock' },
    { symbol: 'DIS', nameEn: 'Disney', nameZh: '迪士尼', aliases: ['walt disney'], market: 'US', type: 'stock' },
    { symbol: 'HD', nameEn: 'Home Depot', nameZh: '家得寶', aliases: ['家得宝'], market: 'US', type: 'stock' },
    { symbol: 'PG', nameEn: 'Procter & Gamble', nameZh: '寶僑', aliases: ['寶潔', '宝洁'], market: 'US', type: 'stock' },
    { symbol: 'LLY', nameEn: 'Eli Lilly', nameZh: '禮來', aliases: ['礼来', '減肥藥'], market: 'US', type: 'stock' },
    { symbol: 'NVO', nameEn: 'Novo Nordisk', nameZh: '諾和諾德', aliases: ['诺和诺德'], market: 'US', type: 'stock' },
    { symbol: 'UNH', nameEn: 'UnitedHealth', nameZh: '聯合健康', aliases: ['联合健康'], market: 'US', type: 'stock' },
    { symbol: 'JNJ', nameEn: 'Johnson & Johnson', nameZh: '嬌生', aliases: ['強生', '强生'], market: 'US', type: 'stock' },
    { symbol: 'XOM', nameEn: 'Exxon Mobil', nameZh: '艾克森美孚', aliases: ['埃克森美孚', '美孚'], market: 'US', type: 'stock' },
    { symbol: 'CVX', nameEn: 'Chevron', nameZh: '雪佛龍', aliases: ['雪佛龙'], market: 'US', type: 'stock' },
    { symbol: 'BA', nameEn: 'Boeing', nameZh: '波音', aliases: ['boeing co'], market: 'US', type: 'stock' },
    { symbol: 'LMT', nameEn: 'Lockheed Martin', nameZh: '洛克希德馬丁', aliases: ['洛馬', '軍工'], market: 'US', type: 'stock' },
    { symbol: 'BABA', nameEn: 'Alibaba', nameZh: '阿里巴巴', aliases: ['阿里', '淘寶'], market: 'US', type: 'stock' },
    { symbol: 'JD', nameEn: 'JD.com', nameZh: '京東', aliases: ['京东'], market: 'US', type: 'stock' },
    { symbol: 'PDD', nameEn: 'PDD Holdings', nameZh: '拼多多', aliases: ['temu'], market: 'US', type: 'stock' },
    { symbol: 'BIDU', nameEn: 'Baidu', nameZh: '百度', aliases: ['baidu'], market: 'US', type: 'stock' },
    { symbol: 'NIO', nameEn: 'NIO', nameZh: '蔚來', aliases: ['蔚来'], market: 'US', type: 'stock' },
    { symbol: 'SPOT', nameEn: 'Spotify', nameZh: 'Spotify', aliases: ['聲田'], market: 'US', type: 'stock' },
    { symbol: 'DUOL', nameEn: 'Duolingo', nameZh: '多鄰國', aliases: ['多邻国'], market: 'US', type: 'stock' },
    { symbol: 'RIVN', nameEn: 'Rivian', nameZh: 'Rivian電動車', aliases: ['電動車'], market: 'US', type: 'stock' },

    // --- Popular US ETFs ---
    { symbol: 'SPY', nameEn: 'SPDR S&P 500 ETF', nameZh: '標普500 ETF', aliases: ['標普', '标普', 'sp500', 'spy'], market: 'US', type: 'stock' },
    { symbol: 'VOO', nameEn: 'Vanguard S&P 500 ETF', nameZh: '先鋒標普500 ETF', aliases: ['標普', '标普500', '先鋒標普', 'vanguard sp500'], market: 'US', type: 'stock' },
    { symbol: 'IVV', nameEn: 'iShares Core S&P 500', nameZh: '安碩標普500 ETF', aliases: ['標普', '标普500'], market: 'US', type: 'stock' },
    { symbol: 'QQQ', nameEn: 'Invesco QQQ Trust', nameZh: '那斯達克100 ETF', aliases: ['那指', '納指', '那斯達克', '纳斯达克', 'qqq'], market: 'US', type: 'stock' },
    { symbol: 'QQQM', nameEn: 'Invesco NASDAQ 100', nameZh: '迷你那斯達克100 ETF', aliases: ['那指', '納指', '那斯達克'], market: 'US', type: 'stock' },
    { symbol: 'VTI', nameEn: 'Vanguard Total Stock', nameZh: '全美股市ETF', aliases: ['全美市場', '全美股票', 'vanguard total'], market: 'US', type: 'stock' },
    { symbol: 'VT', nameEn: 'Vanguard Total World', nameZh: '全世界股市ETF', aliases: ['全球股市', '全世界', '全球etf'], market: 'US', type: 'stock' },
    { symbol: 'VXUS', nameEn: 'Vanguard Total Intl', nameZh: '美國以外全球ETF', aliases: ['非美股市', '國際股市'], market: 'US', type: 'stock' },
    { symbol: 'SCHD', nameEn: 'Schwab US Dividend', nameZh: '嘉信美股高股息ETF', aliases: ['美股高股息', '高股息'], market: 'US', type: 'stock' },
    { symbol: 'SMH', nameEn: 'VanEck Semiconductor', nameZh: '半導體ETF', aliases: ['費半etf', '半导体etf'], market: 'US', type: 'stock' },
    { symbol: 'SOXX', nameEn: 'iShares Semiconductor', nameZh: '安碩半導體ETF', aliases: ['費半etf', '半导体etf'], market: 'US', type: 'stock' },
    { symbol: 'SOXL', nameEn: 'Direxion Semi Bull 3X', nameZh: '三倍做多半導體', aliases: ['費半3倍', '3倍半導體'], market: 'US', type: 'stock' },
    { symbol: 'TQQQ', nameEn: 'ProShares UltraPro QQQ', nameZh: '三倍做多那斯達克', aliases: ['3倍那指', '三倍納指', 'tqqq'], market: 'US', type: 'stock' },
    { symbol: 'SQQQ', nameEn: 'ProShares UltraPro Short', nameZh: '三倍做空那斯達克', aliases: ['做空那指', 'sqqq'], market: 'US', type: 'stock' },
    { symbol: 'TLT', nameEn: 'iShares 20+ Year Treasury', nameZh: '美國20年長債ETF', aliases: ['美債', '長債', '美国国债'], market: 'US', type: 'stock' },
    { symbol: 'SGOV', nameEn: 'iShares 0-3 Month Treasury', nameZh: '美國短債ETF', aliases: ['短債', '美債'], market: 'US', type: 'stock' },
    { symbol: 'BND', nameEn: 'Vanguard Total Bond', nameZh: '全美債券ETF', aliases: ['債券etf', '美債'], market: 'US', type: 'stock' },
    { symbol: 'GLD', nameEn: 'SPDR Gold Shares', nameZh: '黃金ETF', aliases: ['黃金', '黄金etf', 'gold'], market: 'US', type: 'stock' },
    { symbol: 'IBIT', nameEn: 'iShares Bitcoin Trust', nameZh: '貝萊德比特幣ETF', aliases: ['比特幣etf', '比特币etf'], market: 'US', type: 'stock' },
    { symbol: 'ARKK', nameEn: 'ARK Innovation ETF', nameZh: '方舟創新ETF', aliases: ['木頭姐', '方舟'], market: 'US', type: 'stock' },
    { symbol: 'DIA', nameEn: 'SPDR Dow Jones ETF', nameZh: '道瓊工業ETF', aliases: ['道瓊', '道琼'], market: 'US', type: 'stock' },
    { symbol: 'IWM', nameEn: 'iShares Russell 2000', nameZh: '羅素2000 ETF', aliases: ['羅素2000', '罗素2000', '小型股'], market: 'US', type: 'stock' },

    // --- Cryptocurrencies ---
    { symbol: 'BTC-USD', nameEn: 'Bitcoin', nameZh: '比特幣', aliases: ['比特币', 'btc', '大餅', '大饼'], market: 'Crypto', type: 'crypto' },
    { symbol: 'ETH-USD', nameEn: 'Ethereum', nameZh: '以太幣', aliases: ['以太坊', 'eth', '二餅', '二饼'], market: 'Crypto', type: 'crypto' },
    { symbol: 'SOL-USD', nameEn: 'Solana', nameZh: '索拉納', aliases: ['sol', '索拉纳'], market: 'Crypto', type: 'crypto' },
    { symbol: 'BNB-USD', nameEn: 'BNB', nameZh: '幣安幣', aliases: ['币安币', 'bnb', 'binance coin'], market: 'Crypto', type: 'crypto' },
    { symbol: 'XRP-USD', nameEn: 'XRP (Ripple)', nameZh: '瑞波幣', aliases: ['瑞波', 'ripple', 'xrp'], market: 'Crypto', type: 'crypto' },
    { symbol: 'DOGE-USD', nameEn: 'Dogecoin', nameZh: '狗狗幣', aliases: ['狗狗币', 'doge'], market: 'Crypto', type: 'crypto' },
    { symbol: 'ADA-USD', nameEn: 'Cardano', nameZh: '艾達幣', aliases: ['卡尔达诺', 'ada'], market: 'Crypto', type: 'crypto' },
    { symbol: 'AVAX-USD', nameEn: 'Avalanche', nameZh: '雪崩幣', aliases: ['雪崩', 'avax'], market: 'Crypto', type: 'crypto' },
    { symbol: 'LINK-USD', nameEn: 'Chainlink', nameZh: 'Chainlink預言機', aliases: ['link', '預言機'], market: 'Crypto', type: 'crypto' },
    { symbol: 'SUI-USD', nameEn: 'Sui', nameZh: 'Sui幣', aliases: ['sui'], market: 'Crypto', type: 'crypto' },
    { symbol: 'LTC-USD', nameEn: 'Litecoin', nameZh: '萊特幣', aliases: ['莱特币', 'ltc'], market: 'Crypto', type: 'crypto' },
    { symbol: 'DOT-USD', nameEn: 'Polkadot', nameZh: '波卡幣', aliases: ['波卡', 'dot'], market: 'Crypto', type: 'crypto' },
    { symbol: 'UNI-USD', nameEn: 'Uniswap', nameZh: 'Uniswap', aliases: ['uni'], market: 'Crypto', type: 'crypto' },
    { symbol: 'TRX-USD', nameEn: 'TRON', nameZh: '波場幣', aliases: ['波场', 'trx'], market: 'Crypto', type: 'crypto' },
    { symbol: 'TON-USD', nameEn: 'Toncoin', nameZh: 'TON幣', aliases: ['ton'], market: 'Crypto', type: 'crypto' },
    { symbol: 'SHIB-USD', nameEn: 'Shiba Inu', nameZh: '柴犬幣', aliases: ['柴犬币', 'shib'], market: 'Crypto', type: 'crypto' },
    { symbol: 'PEPE-USD', nameEn: 'Pepe', nameZh: '佩佩蛙', aliases: ['pepe'], market: 'Crypto', type: 'crypto' },
    { symbol: 'AAVE-USD', nameEn: 'Aave', nameZh: 'Aave', aliases: ['aave'], market: 'Crypto', type: 'crypto' },
    { symbol: 'USDT-USD', nameEn: 'Tether USD', nameZh: '泰達幣', aliases: ['usdt', '泰达币', '穩定幣'], market: 'Crypto', type: 'crypto' },
    { symbol: 'USDC-USD', nameEn: 'USD Coin', nameZh: 'USDC穩定幣', aliases: ['usdc'], market: 'Crypto', type: 'crypto' },

    // --- Popular Taiwan Stocks & ETFs ---
    { symbol: '2330.TW', nameEn: 'TSMC', nameZh: '台積電', aliases: ['台积电', '護國神山', 'taiwan semiconductor', '2330'], market: 'TW', type: 'stock' },
    { symbol: '2317.TW', nameEn: 'Hon Hai (Foxconn)', nameZh: '鴻海', aliases: ['鸿海', '富士康', 'foxconn', '2317'], market: 'TW', type: 'stock' },
    { symbol: '2454.TW', nameEn: 'MediaTek', nameZh: '聯發科', aliases: ['联发科', '發哥', '2454'], market: 'TW', type: 'stock' },
    { symbol: '2308.TW', nameEn: 'Delta Electronics', nameZh: '台達電', aliases: ['台达电', 'delta', '2308'], market: 'TW', type: 'stock' },
    { symbol: '2382.TW', nameEn: 'Quanta Computer', nameZh: '廣達', aliases: ['广达', 'quanta', '2382'], market: 'TW', type: 'stock' },
    { symbol: '2303.TW', nameEn: 'UMC', nameZh: '聯電', aliases: ['联电', '2303'], market: 'TW', type: 'stock' },
    { symbol: '3711.TW', nameEn: 'ASE Technology', nameZh: '日月光投控', aliases: ['日月光', 'ase', '3711'], market: 'TW', type: 'stock' },
    { symbol: '2881.TW', nameEn: 'Fubon Financial', nameZh: '富邦金', aliases: ['富邦', 'fubon', '2881'], market: 'TW', type: 'stock' },
    { symbol: '2882.TW', nameEn: 'Cathay Financial', nameZh: '國泰金', aliases: ['國泰', '国泰金', 'cathay', '2882'], market: 'TW', type: 'stock' },
    { symbol: '2891.TW', nameEn: 'CTBC Financial', nameZh: '中信金', aliases: ['中信', 'ctbc', '2891'], market: 'TW', type: 'stock' },
    { symbol: '2886.TW', nameEn: 'Mega Financial', nameZh: '兆豐金', aliases: ['兆豐', '兆丰金', '2886'], market: 'TW', type: 'stock' },
    { symbol: '2884.TW', nameEn: 'E.SUN Financial', nameZh: '玉山金', aliases: ['玉山', '2884'], market: 'TW', type: 'stock' },
    { symbol: '2885.TW', nameEn: 'Yuanta Financial', nameZh: '元大金', aliases: ['元大', '2885'], market: 'TW', type: 'stock' },
    { symbol: '2892.TW', nameEn: 'First Financial', nameZh: '第一金', aliases: ['2892'], market: 'TW', type: 'stock' },
    { symbol: '2890.TW', nameEn: 'SinoPac Financial', nameZh: '永豐金', aliases: ['永豐', '2890'], market: 'TW', type: 'stock' },
    { symbol: '3231.TW', nameEn: 'Wistron', nameZh: '緯創', aliases: ['纬创', 'wistron', '3231'], market: 'TW', type: 'stock' },
    { symbol: '6669.TW', nameEn: 'Wiwynn', nameZh: '緯穎', aliases: ['纬颖', 'wiwynn', '6669'], market: 'TW', type: 'stock' },
    { symbol: '2357.TW', nameEn: 'ASUS', nameZh: '華碩', aliases: ['华硕', 'asus', '2357'], market: 'TW', type: 'stock' },
    { symbol: '2353.TW', nameEn: 'Acer', nameZh: '宏碁', aliases: ['acer', '2353'], market: 'TW', type: 'stock' },
    { symbol: '2379.TW', nameEn: 'Realtek', nameZh: '瑞昱', aliases: ['螃蟹', 'realtek', '2379'], market: 'TW', type: 'stock' },
    { symbol: '3034.TW', nameEn: 'Novatek', nameZh: '聯詠', aliases: ['联咏', 'novatek', '3034'], market: 'TW', type: 'stock' },
    { symbol: '3008.TW', nameEn: 'Largan Precision', nameZh: '大立光', aliases: ['largan', '3008'], market: 'TW', type: 'stock' },
    { symbol: '2603.TW', nameEn: 'Evergreen Marine', nameZh: '長榮', aliases: ['長榮海運', '长荣', 'evergreen', '2603'], market: 'TW', type: 'stock' },
    { symbol: '2609.TW', nameEn: 'Yang Ming Marine', nameZh: '陽明', aliases: ['陽明海運', '阳明', '2609'], market: 'TW', type: 'stock' },
    { symbol: '2615.TW', nameEn: 'Wan Hai Lines', nameZh: '萬海', aliases: ['万海', '2615'], market: 'TW', type: 'stock' },
    { symbol: '2618.TW', nameEn: 'EVA Air', nameZh: '長榮航', aliases: ['長榮航空', '2618'], market: 'TW', type: 'stock' },
    { symbol: '2610.TW', nameEn: 'China Airlines', nameZh: '華航', aliases: ['中華航空', '2610'], market: 'TW', type: 'stock' },
    { symbol: '2412.TW', nameEn: 'Chunghwa Telecom', nameZh: '中華電', aliases: ['中華電信', '中华电', '2412'], market: 'TW', type: 'stock' },
    { symbol: '2002.TW', nameEn: 'China Steel', nameZh: '中鋼', aliases: ['中钢', '2002'], market: 'TW', type: 'stock' },
    { symbol: '1301.TW', nameEn: 'Formosa Plastics', nameZh: '台塑', aliases: ['1301'], market: 'TW', type: 'stock' },
    { symbol: '1303.TW', nameEn: 'Nan Ya Plastics', nameZh: '南亞', aliases: ['南亚', '1303'], market: 'TW', type: 'stock' },
    { symbol: '1216.TW', nameEn: 'Uni-President', nameZh: '統一', aliases: ['统一', '1216'], market: 'TW', type: 'stock' },
    { symbol: '2912.TW', nameEn: 'President Chain Store', nameZh: '統一超', aliases: ['7-11', '2912'], market: 'TW', type: 'stock' },
    { symbol: '3017.TW', nameEn: 'Asia Vital Components', nameZh: '奇鋐', aliases: ['奇鋐散熱', 'avc', '3017'], market: 'TW', type: 'stock' },
    { symbol: '3324.TWO', nameEn: 'Auras Technology', nameZh: '雙鴻', aliases: ['双鸿', 'auras', '3324'], market: 'TW', type: 'stock' },
    { symbol: '3661.TW', nameEn: 'Alchip', nameZh: '世芯-KY', aliases: ['世芯', 'alchip', '3661'], market: 'TW', type: 'stock' },
    { symbol: '3443.TW', nameEn: 'Global Unichip', nameZh: '創意', aliases: ['guc', '3443'], market: 'TW', type: 'stock' },
    { symbol: '3293.TWO', nameEn: 'IGS', nameZh: '鈊象', aliases: ['igs', '3293'], market: 'TW', type: 'stock' },
    { symbol: '5274.TWO', nameEn: 'ASPEED Technology', nameZh: '信驊', aliases: ['信骅', '股王', 'aspeed', '5274'], market: 'TW', type: 'stock' },
    { symbol: '6488.TWO', nameEn: 'GlobalWafers', nameZh: '環球晶', aliases: ['环球晶', '6488'], market: 'TW', type: 'stock' },
    { symbol: '8069.TWO', nameEn: 'E Ink', nameZh: '元太', aliases: ['電子紙', 'eink', '8069'], market: 'TW', type: 'stock' },
    { symbol: '2345.TW', nameEn: 'Accton', nameZh: '智邦', aliases: ['accton', '2345'], market: 'TW', type: 'stock' },
    { symbol: '2376.TW', nameEn: 'Gigabyte', nameZh: '技嘉', aliases: ['gigabyte', '2376'], market: 'TW', type: 'stock' },
    { symbol: '2356.TW', nameEn: 'Inventec', nameZh: '英業達', aliases: ['英业达', '2356'], market: 'TW', type: 'stock' },
    { symbol: '2327.TW', nameEn: 'Yageo', nameZh: '國巨', aliases: ['国巨', 'yageo', '2327'], market: 'TW', type: 'stock' },
    { symbol: '1519.TW', nameEn: 'Fortune Electric', nameZh: '華城', aliases: ['重電', '1519'], market: 'TW', type: 'stock' },
    { symbol: '1504.TW', nameEn: 'TECO Electric', nameZh: '東元', aliases: ['1504'], market: 'TW', type: 'stock' },
    { symbol: '2371.TW', nameEn: 'Tatung', nameZh: '大同', aliases: ['2371'], market: 'TW', type: 'stock' },

    // --- Popular Taiwan ETFs ---
    { symbol: '0050.TW', nameEn: 'Yuanta Taiwan 50', nameZh: '元大台灣50', aliases: ['台灣50', '台湾50', '0050'], market: 'TW', type: 'stock' },
    { symbol: '006208.TW', nameEn: 'Fubon Taiwan 50', nameZh: '富邦台50', aliases: ['台50', '富邦台灣50', '006208'], market: 'TW', type: 'stock' },
    { symbol: '0056.TW', nameEn: 'Yuanta High Dividend', nameZh: '元大高股息', aliases: ['高股息', '0056'], market: 'TW', type: 'stock' },
    { symbol: '00878.TW', nameEn: 'Cathay Taiwan High Div', nameZh: '國泰永續高股息', aliases: ['國泰高股息', '高股息', '00878'], market: 'TW', type: 'stock' },
    { symbol: '00919.TW', nameEn: 'Capital Taiwan Select HD', nameZh: '群益台灣精選高息', aliases: ['群益高股息', '00919'], market: 'TW', type: 'stock' },
    { symbol: '00929.TW', nameEn: 'Fuh Hwa Taiwan Tech HD', nameZh: '復華台灣科技優息', aliases: ['月配息', '00929'], market: 'TW', type: 'stock' },
    { symbol: '00940.TW', nameEn: 'Yuanta Taiwan Value HD', nameZh: '元大台灣價值高息', aliases: ['00940'], market: 'TW', type: 'stock' },
    { symbol: '00713.TW', nameEn: 'Yuanta TW High Div Low Vol', nameZh: '元大台灣高息低波', aliases: ['高息低波', '00713'], market: 'TW', type: 'stock' },
    { symbol: '00631L.TW', nameEn: 'Yuanta Daily TW 50 Bull 2X', nameZh: '元大台灣50正2', aliases: ['正2', '0050正2', '台灣50正2', '00631l'], market: 'TW', type: 'stock' },
    { symbol: '00679B.TWO', nameEn: 'Yuanta US Treasury 20+', nameZh: '元大美債20年', aliases: ['美債20年', '美債', '00679b'], market: 'TW', type: 'stock' },
    { symbol: '00687B.TWO', nameEn: 'Cathay US Treasury 20+', nameZh: '國泰20年美債', aliases: ['國泰美債', '美債', '00687b'], market: 'TW', type: 'stock' },
    { symbol: '00757.TW', nameEn: 'Uni-President FANG+', nameZh: '統一FANG+', aliases: ['fang+', '尖牙股', '00757'], market: 'TW', type: 'stock' },
    { symbol: '00646.TW', nameEn: 'Yuanta S&P 500 ETF', nameZh: '元大S&P500', aliases: ['標普500', 'sp500', '00646'], market: 'TW', type: 'stock' },
    { symbol: '00662.TW', nameEn: 'Fubon NASDAQ 100 ETF', nameZh: '富邦NASDAQ', aliases: ['那斯達克', '00662'], market: 'TW', type: 'stock' },
    { symbol: '00830.TW', nameEn: 'Cathay PHLX Semi ETF', nameZh: '國泰費城半導體', aliases: ['費半', '費城半導體', '00830'], market: 'TW', type: 'stock' },
    { symbol: '00881.TW', nameEn: 'Cathay Taiwan 5G Plus', nameZh: '國泰台灣5G+', aliases: ['5g', '00881'], market: 'TW', type: 'stock' },
    { symbol: '00891.TW', nameEn: 'CTBC Taiwan ESG Leading', nameZh: '中信關鍵半導體', aliases: ['00891'], market: 'TW', type: 'stock' },
    { symbol: '00935.TW', nameEn: 'Nomura Taiwan Innovative Tech', nameZh: '野村臺灣新科技50', aliases: ['00935'], market: 'TW', type: 'stock' },
    { symbol: '0052.TW', nameEn: 'Fubon Taiwan Tech', nameZh: '富邦科技', aliases: ['小台積', '0052'], market: 'TW', type: 'stock' },
    { symbol: '00751B.TWO', nameEn: 'Yuanta Investment Grade Bond', nameZh: '元大AAA至A公司債', aliases: ['公司債', '00751b'], market: 'TW', type: 'stock' },
    { symbol: '00937B.TWO', nameEn: 'Capital ESG IG 20+ Bond', nameZh: '群益ESG投等債20+', aliases: ['投等債', '00937b'], market: 'TW', type: 'stock' },
];

export function normalizeSearchText(input: string): string {
    return input.normalize('NFKC').trim().toLowerCase();
}

export function hasCjkCharacters(input: string): boolean {
    return /[\u4e00-\u9fff]/.test(input);
}

function getBaseSymbol(upperSym: string): string {
    return upperSym
        .replace(/\.TW(O)?$/i, '')
        .replace(/-USD(T)?$/i, '');
}

const CATALOG_BY_EXACT_SYMBOL = new Map<string, BilingualStockEntry>();
const CATALOG_BY_BASE_SYMBOL = new Map<string, BilingualStockEntry>();

for (const entry of BILINGUAL_STOCK_CATALOG) {
    const exact = entry.symbol.toUpperCase();
    CATALOG_BY_EXACT_SYMBOL.set(exact, entry);
    const base = getBaseSymbol(exact);
    if (base && !CATALOG_BY_BASE_SYMBOL.has(base)) {
        CATALOG_BY_BASE_SYMBOL.set(base, entry);
    }
}

export function findCatalogEntryBySymbol(symbol: string): BilingualStockEntry | undefined {
    const upper = normalizeSearchText(symbol).toUpperCase();
    if (!upper) return undefined;
    const exact = CATALOG_BY_EXACT_SYMBOL.get(upper);
    if (exact) return exact;
    if (!upper.includes('.') && !upper.includes('-')) {
        return CATALOG_BY_BASE_SYMBOL.get(upper);
    }
    return undefined;
}

export function formatBilingualName(entry: Pick<BilingualStockEntry, 'nameEn' | 'nameZh' | 'market'>): string {
    const en = entry.nameEn.trim();
    const zh = entry.nameZh.trim();
    if (!en) return zh;
    if (!zh || normalizeSearchText(en) === normalizeSearchText(zh)) return en;
    if (entry.market === 'TW' || entry.market === 'Index') {
        return `${zh} · ${en}`;
    }
    return `${en} · ${zh}`;
}

export function enrichResultName(symbol: string, rawName: string): string {
    const cleaned = rawName.trim();
    const entry = findCatalogEntryBySymbol(symbol);
    if (!entry) return cleaned || symbol;
    if (!cleaned || normalizeSearchText(cleaned) === normalizeSearchText(symbol)) {
        return formatBilingualName(entry);
    }
    const lowerRaw = normalizeSearchText(cleaned);
    const lowerZh = normalizeSearchText(entry.nameZh);
    const lowerEn = normalizeSearchText(entry.nameEn);
    const hasZh = !lowerZh || lowerRaw.includes(lowerZh);
    const hasEn = !lowerEn || lowerRaw.includes(lowerEn);
    if (hasZh && hasEn) return cleaned;
    if (hasZh && !hasEn) return `${cleaned} · ${entry.nameEn}`;
    if (hasEn && !hasZh) {
        return entry.market === 'TW' || entry.market === 'Index'
            ? `${entry.nameZh} · ${cleaned}`
            : `${cleaned} · ${entry.nameZh}`;
    }
    // Preserve official Chinese names from TWSE/TPEx if raw already has CJK
    if (hasCjkCharacters(cleaned)) {
        return entry.market === 'TW' ? `${cleaned} · ${entry.nameEn}` : `${cleaned} · ${entry.nameZh}`;
    }
    return `${cleaned} · ${entry.nameZh}`;
}

function scoreEntry(entry: BilingualStockEntry, q: string): number {
    const sym = normalizeSearchText(entry.symbol);
    const baseSym = getBaseSymbol(sym.toUpperCase()).toLowerCase();
    const zh = normalizeSearchText(entry.nameZh);
    const en = normalizeSearchText(entry.nameEn);
    const aliases = (entry.aliases ?? []).map(normalizeSearchText);

    // 1. Exact symbol or base ticker match (e.g. "2330" -> "2330.TW", "btc" -> "BTC-USD")
    if (sym === q || baseSym === q) return 1000;
    // 2. Exact Chinese/English name or alias match
    if (zh === q || en === q || aliases.includes(q)) return 900;
    // 3. Prefix match on symbol or base ticker
    if (baseSym.startsWith(q) || sym.startsWith(q)) return 750 - baseSym.length;
    // 4. Prefix match on names / aliases
    if (zh.startsWith(q) || en.startsWith(q) || aliases.some((a) => a.startsWith(q))) return 650 - zh.length;
    // 5. Substring match on names / aliases
    if (zh.includes(q) || en.includes(q) || aliases.some((a) => a.includes(q))) return 450 - zh.length;
    // 6. Substring match on symbol only when query has >= 2 chars and is not purely numeric
    if (q.length >= 2 && !/^\d+$/.test(q) && sym.includes(q)) return 300 - sym.length;
    return 0;
}

export function searchLocalBilingualCatalog(
    query: string,
    market: CatalogMarket | 'ALL' = 'ALL',
    limit = 12,
): BilingualStockEntry[] {
    const q = normalizeSearchText(query);
    if (!q) return [];

    const scored: Array<{ entry: BilingualStockEntry; score: number }> = [];
    for (const entry of BILINGUAL_STOCK_CATALOG) {
        if (market !== 'ALL' && entry.market !== market) continue;
        const score = scoreEntry(entry, q);
        if (score > 0) {
            scored.push({ entry, score });
        }
    }

    scored.sort((a, b) => (b.score - a.score) || a.entry.symbol.localeCompare(b.entry.symbol));
    return scored.slice(0, limit).map((item) => item.entry);
}
