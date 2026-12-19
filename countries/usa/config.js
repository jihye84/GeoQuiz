var COUNTRY_CONFIG = {
    id: 'usa',
    name: '미국',
    emoji: '🇺🇸',
    
    // 지도 설정
    mapConfig: { width: 975, height: 610 },
    projection: 'albersUsa',
    ttsLang: 'en-US',
    
    modes: [
        {
            id: 'top5',
            label: '이지 모드 (핵심 5개 주)',
            dataFiles: {
                regions: 'countries/usa/states.json',
                baseRegions: 'countries/usa/states.json',
                provinces: null,
                descriptions: 'countries/usa/descriptions.js',
                images: 'countries/usa/images.js',
            },
            topoConfig: {
                regions: { objectName: 'states' },
                baseRegions: { objectName: 'states' },
                provinces: null,
            },
            hierarchy: {
                hasProvinces: false,
                provinceCodeDigits: 0,
                regionCodeField: 'code', 
                regionNameField: 'name_ko',
                filter: (f) => f.properties.isTop5 === true
            },
            labels: {
                sidebarTitle: '미국 핵심 5개 주',
                quizUnit: '주',
                nationwideLabel: '핵심 5개 주',
            }
        },
        {
            id: 'states',
            label: '미국 50개 주 퀴즈',
            dataFiles: {
                regions: 'countries/usa/states.json',
                provinces: null,
                descriptions: 'countries/usa/descriptions.js',
                images: 'countries/usa/images.js',
            },
            topoConfig: {
                regions: { objectName: 'states' },
                provinces: null,
            },
            hierarchy: {
                hasProvinces: false,
                provinceCodeDigits: 0,
                regionCodeField: 'code',
                regionNameField: 'name_ko',
                // 50개 주만 (워싱턴 D.C.와 지도에 안 그려지는 해외 영토는 뺌)
                filter: (f) => !['District of Columbia', 'American Samoa', 'Guam',
                    'Commonwealth of the Northern Mariana Islands', 'Puerto Rico',
                    'United States Virgin Islands'].includes(f.properties.code)
            },
            labels: {
                sidebarTitle: '미국 주',
                quizUnit: '주',
                nationwideLabel: '전체 50개 주',
            },
            provinces: null
        },
        {
            id: 'cities-west',
            label: '미국 서부 주요 도시 퀴즈',
            dataFiles: {
                regions: 'countries/usa/cities.json',
                baseRegions: 'countries/usa/states.json',
                provinces: null,
                descriptions: 'countries/usa/cities-descriptions.js',
                images: 'countries/usa/cities-images.js',
            },
            topoConfig: {
                regions: null,
                baseRegions: { objectName: 'states' },
                provinces: null,
            },
            hierarchy: {
                hasProvinces: false,
                provinceCodeDigits: 0,
                regionCodeField: 'code',
                regionNameField: 'name_ko',
                filter: (f) => f.properties.region === 'west'
            },
            labels: {
                sidebarTitle: '미국 서부 도시',
                quizUnit: '도시',
                nationwideLabel: '서부 주요 도시',
            },
            provinces: null
        },
        {
            id: 'cities-central',
            label: '미국 중부 주요 도시 퀴즈',
            dataFiles: {
                regions: 'countries/usa/cities.json',
                baseRegions: 'countries/usa/states.json',
                provinces: null,
                descriptions: 'countries/usa/cities-descriptions.js',
                images: 'countries/usa/cities-images.js',
            },
            topoConfig: {
                regions: null,
                baseRegions: { objectName: 'states' },
                provinces: null,
            },
            hierarchy: {
                hasProvinces: false,
                provinceCodeDigits: 0,
                regionCodeField: 'code',
                regionNameField: 'name_ko',
                filter: (f) => f.properties.region === 'central'
            },
            labels: {
                sidebarTitle: '미국 중부 도시',
                quizUnit: '도시',
                nationwideLabel: '중부 주요 도시',
            },
            provinces: null
        },
        {
            id: 'cities-east',
            label: '미국 동부 주요 도시 퀴즈',
            dataFiles: {
                regions: 'countries/usa/cities.json',
                baseRegions: 'countries/usa/states.json',
                provinces: null,
                descriptions: 'countries/usa/cities-descriptions.js',
                images: 'countries/usa/cities-images.js',
            },
            topoConfig: {
                regions: null,
                baseRegions: { objectName: 'states' },
                provinces: null,
            },
            hierarchy: {
                hasProvinces: false,
                provinceCodeDigits: 0,
                regionCodeField: 'code',
                regionNameField: 'name_ko',
                filter: (f) => f.properties.region === 'east'
            },
            labels: {
                sidebarTitle: '미국 동부 도시',
                quizUnit: '도시',
                nationwideLabel: '동부 주요 도시',
            },
            provinces: null
        }
    ]
};
