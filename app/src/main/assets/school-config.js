/* 柳州职业技术大学单校分支配置：只服务本校。 */
window.SCHOOL_CONFIG = {
  single: true,
  id: 'lzzy',
  school: '柳州职业技术大学',
  short: '柳职大',
  appName: '柳职大课表',
  base: 'https://zfjw.lzzy.net',
  apiRoot: 'https://zfjw.lzzy.net/jwglxt',
  vendor: 'zf',
  ssoUrl: 'https://zfjw.lzzy.net/sso/jziotlogin',
  template: 'p12',
  semesterStart: '2026-08-31',
  weatherCity: { p: '广西壮族自治区', c: '柳州市', d: '城中区' },
  match: 'lzzy',
  whitelistText: 'zfjw.lzzy.net（教务系统）、authserver.lzzy.net（统一身份认证）',
  updateRepo: 'lixiaaaaa123/jiaowu-kebiao',
  updateTagPrefix: 'lzzy-v'
};