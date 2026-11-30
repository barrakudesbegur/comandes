Pod::Spec.new do |s|
  s.name           = 'TapToPayEducation'
  s.version        = '1.0.0'
  s.summary        = "Apple's How to Tap screens for Tap to Pay on iPhone"
  s.description    = "Presents ProximityReaderDiscovery's merchant education (How to Tap), which Apple requires before review."
  s.author         = 'Barrakudes'
  s.homepage       = 'https://github.com/barrakudesbegur/comandes'
  s.license        = 'GPL-3.0-or-later'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'ProximityReader'
  s.source_files   = '**/*.swift'
end
